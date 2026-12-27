"""The background importer only sees disposable songs in these tests."""
import io
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time
import unittest
from unittest.mock import patch
from urllib.request import Request, urlopen
from urllib.error import HTTPError

import numpy as np
import soundfile as sf
import catalog
import demand
import server
from import_queue import ImportQueue


class QueueTest(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(TemporaryDirectory())
        self.lib = Path(tmp)
        stream = io.BytesIO()
        sf.write(stream, .1*np.sin(np.arange(44100)*.2), 44100, format='WAV')
        self.raw = stream.getvalue()
        self.queue = ImportQueue()
        self.busy = threading.Lock()
        self.addCleanup(self.cleanup)

    def cleanup(self):
        self.wait()
        if self.queue._temp:
            self.queue._temp.cleanup()

    def wait(self):
        deadline = time.monotonic()+8
        while self.queue.active() and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertFalse(self.queue.active())
        return self.queue.snapshot()['jobs']

    def add(self, raw=None, **opts):
        raw = self.raw if raw is None else raw
        return self.queue.enqueue(self.lib, self.busy, io.BytesIO(raw), opts, len(raw))['key']

    def test_pair_and_do_not_replace_existing_by_default(self):
        self.queue.control(dict(action='pause'))
        for text in ['あ','い']:
            data = ('[00:00.1]'+text).encode()
            self.add(data+self.raw, kind='lrc', lyrics=len(data))
        self.assertEqual([j['state'] for j in self.wait()], ['waiting']*2)
        self.queue.control(dict(action='resume'))
        a,b = self.wait()
        self.assertEqual((a['state'],b['state']), ('done','done'))
        self.assertEqual(a['id'], b['id'])
        path = catalog.lyric_file(self.lib/a['id'])
        self.assertEqual(json.loads(path.read_text('utf8'))['rows'][0]['parts'][0][0], 'あ')
        self.assertFalse(any(Path(self.queue._temp.name).iterdir()))
        self.queue.control(dict(action='clear'))
        self.assertFalse(self.wait())

    def test_lock_contention_cancel_and_retry_after_failure(self):
        with self.busy:
            k = self.add()
            self.queue.control(dict(action='cancel',key=k))
        self.assertEqual(self.wait()[0]['state'], 'cancelled')
        with patch.object(demand,'add',side_effect=ValueError('暂时不可用')):
            bad = self.add()
            self.assertEqual(self.wait()[-1]['state'],'error')
        self.queue.control(dict(action='retry',key=bad))
        self.assertEqual(self.wait()[-1]['state'],'done')
        self.assertFalse(self.busy.locked())

    def test_running_cancel_does_not_cancel_the_next_song(self):
        ready, resume = threading.Event(), threading.Event()
        def run(*args):
            ready.set()
            resume.wait(5)
            args[5](30, '分离')
            return 'a'*24
        with patch.object(demand,'add',side_effect=run):
            first=self.add()
            self.assertTrue(ready.wait(3))
            self.add()
            self.queue.control(dict(action='cancel',key=first))
            resume.set()
            self.assertEqual([j['state'] for j in self.wait()], ['cancelled','done'])

    def test_duplicate_response_and_late_cancel(self):
        self.queue.control(dict(action='pause'))
        key = '1'*32
        for _ in range(2):
            self.assertEqual(self.add(key=key), key)
        self.assertEqual(len(self.wait()), 1)
        self.queue.control(dict(action='cancel-upload', key=key))
        self.assertEqual(self.wait()[0]['state'], 'cancelled')
        self.queue.control(dict(action='clear'))
        self.add(key=key)
        early = '2'*32
        self.queue.control(dict(action='cancel-upload', key=early))
        self.add(key=early)
        self.assertFalse(self.wait())
        self.assertFalse(any(Path(self.queue._temp.name).iterdir()))

    def test_cancel_during_upload_and_reserve_concurrent_space(self):
        ready, resume = threading.Event(), threading.Event()
        key = 'a'*32
        class SlowBody(io.BytesIO):
            def read(self, n):
                if n:
                    ready.set()
                    resume.wait(4)
                return super().read(n)
        self.queue.MAX_STAGED = len(self.raw)
        with ThreadPoolExecutor(1) as pool:
            result = pool.submit(self.queue.enqueue,self.lib,self.busy,SlowBody(self.raw),
                                 dict(key=key),len(self.raw))
            try:
                self.assertTrue(ready.wait(3))
                self.assertTrue(self.queue.active())
                with self.assertRaisesRegex(ValueError,'仍在传送'):
                    self.add(key=key)
                with self.assertRaisesRegex(ValueError,'暂存'):
                    self.add()
                self.queue.control(dict(action='cancel-upload', key=key))
            finally:
                resume.set()
            with self.assertRaisesRegex(ValueError,'已取消'):
                result.result(timeout=3)
        self.assertFalse(self.wait())
        self.assertFalse(any(Path(self.queue._temp.name).iterdir()))
        self.add()
        self.assertEqual(self.wait()[0]['state'],'done')

    def test_space_limit_counts_waiting_and_failed_jobs_until_removed(self):
        self.queue.MAX_STAGED = len(self.raw)
        with patch('import_queue.shutil.disk_usage') as usage:
            usage.return_value.free = self.queue.MIN_FREE+len(self.raw)-1
            with self.assertRaisesRegex(ValueError,'临时盘空间不足'):
                self.add()
        self.queue.control(dict(action='pause'))
        key = self.add()
        with self.assertRaisesRegex(ValueError,'暂存'):
            self.add()
        with patch.object(demand,'add',side_effect=ValueError('暂时不可用')):
            self.queue.control(dict(action='resume'))
            self.assertEqual(self.wait()[0]['state'],'error')
        with self.assertRaisesRegex(ValueError,'暂存'):
            self.add()
        self.queue.control(dict(action='cancel',key=key))
        self.add()
        self.assertEqual(self.wait()[-1]['state'],'done')

    def test_lyrics_retry_never_restores_removed_song(self):
        data = '[00:00.1]あ'.encode()
        with patch('lyrics.create',side_effect=ValueError('稍后重试')):
            key = self.add(data+self.raw,kind='lrc',lyrics=len(data))
            job = self.wait()[0]
        self.assertEqual(job['state'],'error')
        self.assertTrue(job['id'])
        self.assertEqual([f.suffix for f in Path(self.queue._temp.name).iterdir()], ['.text'])
        folder = self.lib/job['id']
        catalog.change(self.lib,dict(action='remove',ids=[job['id']]))
        self.queue.control(dict(action='retry',key=key))
        self.assertIn('已移除',self.wait()[0]['message'])
        self.assertFalse(catalog.visible(folder))
        catalog.change(self.lib,dict(action='restore',ids=[job['id']]))
        with patch.object(demand,'add',side_effect=AssertionError('unexpected audio retry')):
            self.queue.control(dict(action='retry',key=key))
            self.assertEqual(self.wait()[0]['state'],'done')
        self.assertTrue(catalog.lyric_file(folder).is_file())
        self.assertFalse(any(Path(self.queue._temp.name).iterdir()))

    def test_web_lyrics_validate_before_committing_audio(self):
        for data in (b'{', b'[]', b'{"url":"https://example.invalid/","lines":[]}',
                     b'{"url":"https://utaten.com/lyric/x/","lines":[{"parts":[]}]}'):
            with self.subTest(data=data), self.assertRaises(ValueError):
                self.add(data+self.raw, kind='web',lyrics=len(data))
        with self.assertRaises(ValueError):
            self.add(kind='web')
        self.assertFalse(self.wait())
        self.assertFalse(any(self.lib.iterdir()))
        self.assertFalse(any(Path(self.queue._temp.name).iterdir()))

    def test_web_lyrics_retry_uses_only_the_confirmed_snapshot(self):
        body = dict(url='https://utaten.com/lyric/demo1/?ignored', title='練習',
                    lines=[dict(parts=[['音','おと']], a=11),dict(parts=[['あ','']],stanza=True)],
                    warnings=['preview only'])
        data = json.dumps(body,ensure_ascii=False).encode()
        self.queue.control(dict(action='pause'))
        with patch('web_lyrics.fetch',side_effect=AssertionError('unexpected site request')) as fetch:
            key = self.add(data+self.raw,kind='web',lyrics=len(data),method='fast')
            files = list(Path(self.queue._temp.name).glob('*.text'))
            self.assertEqual(len(files),1)
            text = files[0].read_bytes()
            self.assertEqual(json.loads(text),dict(
                url='https://utaten.com/lyric/demo1/',title='練習',artist='',
                lines=[dict(parts=[['音','おと']],stanza=False),dict(parts=[['あ','']],stanza=True)]))
            self.assertNotIn('utaten',json.dumps(self.wait()))
            with patch('lyrics.create',side_effect=[ValueError('分析暂时不可用'),None]) as create:
                self.queue.control(dict(action='resume'))
                self.assertEqual(self.wait()[0]['state'],'error')
                self.queue.control(dict(action='retry',key=key))
                self.assertEqual(self.wait()[0]['state'],'done')
                self.assertEqual(create.call_count,2)
                for call in create.call_args_list:
                    self.assertEqual(call.args[1:3],('web',text))
                    self.assertEqual(call.args[4],'fast')
            fetch.assert_not_called()
        self.assertFalse(any(Path(self.queue._temp.name).iterdir()))

    def test_http_contract_and_incomplete_upload(self):
        http = self.enterContext(server.LocalServer((server.HOST,0),server.Handler))
        base = f'http://{server.HOST}:{http.server_port}'
        self.enterContext(patch.multiple(server,LIB=self.lib,PORT=http.server_port,BASE=base,
                                         imports=self.queue,busy=self.busy,queue_slot=server.QueueSlot(self.busy)))
        worker = threading.Thread(target=http.serve_forever,args=(.02,),daemon=True)
        worker.start()
        self.addCleanup(worker.join, 2)
        self.addCleanup(http.shutdown)
        def post(path,body):
            with urlopen(Request(base+path, data=body,headers={'X-VocalScope':'1'}),timeout=5) as r:
                return json.load(r)
        for params in ['mode=fake','kind=pdf','lyrics=123','lyrics=-1','lyrics=bad','key=invalid']:
            with self.assertRaises(HTTPError) as error:
                post('/queue/add?'+params,self.raw)
            self.assertEqual(error.exception.code,400)
        with self.assertRaises(ValueError):
            self.queue.enqueue(self.lib,self.busy,io.BytesIO(b'x'),{},5)
        key=post('/queue/add?name=test.wav',self.raw)['key']
        self.wait()
        with urlopen(base+'/queue',timeout=5) as response:
            job=json.load(response)['jobs'][0]
        self.assertEqual(job['key'],key)
        self.assertEqual(job['state'],'done')
        self.assertFalse(any(k.startswith('_') for k in job))
        post('/queue',b'{"action":"clear"}')
        self.assertFalse(self.wait())
