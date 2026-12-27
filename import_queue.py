"""Process local uploads in order without tying the worker to an open tab."""
from collections import OrderedDict
from pathlib import Path
import hashlib
import json
import logging
import re
import shutil
import tempfile
import threading
import time
import uuid

import catalog


class ImportQueue:
    MAX_STAGED = 4 * 1024**3
    MIN_FREE = 1024**3

    def __init__(self):
        self._lock = threading.Lock()
        self._jobs = OrderedDict()
        self._uploads = {}
        self._closed = OrderedDict()
        self._worker = None
        self._paused = False
        self._temp = None

    def snapshot(self):
        with self._lock:
            return dict(paused=self._paused, jobs=[
                {k: v for k, v in job.items() if not k.startswith('_')}
                for job in self._jobs.values()])

    def active(self):
        with self._lock:
            return self._worker is not None or bool(self._uploads)

    def _retire(self, key):
        # A cancel may arrive before the original POST. Keep only small,
        # bounded receipts, never the song or lyrics, after clearing a job.
        self._closed[key] = None
        if len(self._closed) > 4096:
            self._closed.popitem(last=False)

    def _start(self):
        if self._worker is None and not self._paused:
            self._worker = threading.Thread(target=self._run, daemon=True)
            self._worker.start()

    def _space_error(self, size, written=0):
        reserved = sum(self._uploads.values()) + size
        staged = sum(j['_size'] for j in self._jobs.values())
        if staged + reserved > self.MAX_STAGED:
            return '批量暂存已达 4 GB 上限，请继续队列或移除失败任务后重试。'
        if shutil.disk_usage(self._temp.name).free < reserved - written + self.MIN_FREE:
            return '临时盘空间不足，暂存后需保留 1 GB 可用空间，请清理后重试。'

    def _reserve(self, key, length):
        with self._lock:
            if key in self._jobs or key in self._closed:
                return None, ''
            if key in self._uploads:
                return None, '该文件仍在传送，请稍后查看任务。'
            if self._temp is None:
                self._temp = tempfile.TemporaryDirectory(prefix='uta-uploads-')
            error = self._space_error(length)
            if error:
                return None, error
            self._uploads[key] = length
            return Path(self._temp.name) / (key + '.audio'), ''

    def enqueue(self, lib, busy, request, query, length):
        """Body = optional short lyric file followed by the original audio."""
        mode = query.get('mode', 'original')
        kind = query.get('kind', '')
        method = query.get('method', 'quality')
        count = int(query.get('lyrics', 0))
        key = query.get('key', uuid.uuid4().hex)
        if (mode not in ('original', *catalog.MODES) or method not in ('quality', 'fast')
                or not re.fullmatch('[0-9a-f]{32}', key)
                or kind not in ('', 'auto', 'txt', 'lrc', 'pdf', 'web')
                or not 0 <= count <= 12*1024**2 or bool(count) != (kind not in ('', 'auto'))
                or not 0 < length-count <= 1024**3):
            raise ValueError('批量参数无效，请检查文件大小和格式。')
        path, error = self._reserve(key, length)
        if path is None:
            # Closing an HTTP/1.0 socket with unread POST bytes can reset
            # the connection on Windows before the browser sees our reply.
            # Drain in bounded blocks without writing or holding the lock.
            while length:
                block = request.read(min(524288, length))
                if not block:
                    break
                length -= len(block)
            if error:
                raise ValueError(error)
            return dict(key=key)
        try:
            lyric = request.read(count)
            if len(lyric) != count:
                raise ValueError('歌词读取不完整。')
            remaining = length - count
            digest = hashlib.sha256()
            with path.open('xb') as out:
                while remaining:
                    with self._lock:
                        if key in self._closed:
                            raise ValueError('传送已取消。')
                    block = request.read(min(524288, remaining))
                    if not block:
                        raise ValueError('音乐文件读取不完整。')
                    digest.update(block)
                    out.write(block)
                    remaining -= len(block)
            if kind == 'web':
                # Only a validated text snapshot travels with the job. A
                # resumed or retried job never needs to visit the site.
                from web_import import validate
                try:
                    body = json.loads(lyric.decode('utf8'))
                except (ValueError, RecursionError) as exc:
                    raise ValueError('网址歌词数据无效，请重新获取预览。') from exc
                lyric = json.dumps(validate(body), ensure_ascii=False, separators=(',', ':')).encode('utf8')
                length += len(lyric) - count
                if len(lyric) > count:
                    with self._lock:
                        error = self._space_error(len(lyric) - count, written=length-len(lyric))
                        if error:
                            raise ValueError(error)
                        self._uploads[key] = length
            if count:
                path.with_suffix('.text').write_bytes(lyric)
            job = dict(key=key, name=query.get('name', 'audio')[:220], mode=mode,
                       kind=kind, state='waiting', progress=0, message='等待处理', id='',
                       _lib=lib, _busy=busy, _path=path, _ids=catalog.keys(digest), _size=length,
                       _method=method, _pitch=query.get('pitch') == '1',
                       _replace=query.get('replace') == '1', _cancel=threading.Event())
            with self._lock:
                if key in self._closed:
                    raise ValueError('传送已取消。')
                del self._uploads[key]
                self._jobs[key] = job
                self._start()
            return dict(key=key)
        except Exception:
            self._discard(dict(_path=path))
            with self._lock:
                self._uploads.pop(key, None)
            raise

    @staticmethod
    def _discard(job):
        path = job['_path']
        for f in (path, path.with_suffix('.text')):
            try:
                f.unlink(missing_ok=True)
            except OSError:
                logging.warning('批量任务临时文件将在服务退出时清理。')
        job['_size'] = 0

    def control(self, body):
        action = body.get('action')
        with self._lock:
            if action in ('pause', 'resume'):
                self._paused = action == 'pause'
                self._start()
            elif action == 'clear':
                for key, job in list(self._jobs.items()):
                    if job['state'] in ('done', 'cancelled'):
                        self._retire(key)
                        del self._jobs[key]
            else:
                key = str(body.get('key'))
                job = self._jobs.get(key)
                if action == 'cancel-upload' and re.fullmatch('[0-9a-f]{32}', key):
                    if not job:
                        self._retire(key)
                        return {'ok': True}
                    if job['state'] == 'done':
                        raise ValueError('该任务已完成，无法取消。')
                    if job['state'] == 'cancelled':
                        return {'ok': True}
                    action = 'cancel'
                if not job:
                    raise ValueError('任务已不存在。')
                if action == 'retry' and job['state'] == 'error':
                    job.update(state='waiting', message='等待重试', progress=0)
                    job['_cancel'].clear()
                    self._jobs.move_to_end(job['key'])
                    self._start()
                elif action == 'cancel' and job['state'] in ('waiting','error','running'):
                    job['_cancel'].set()
                    if job['state'] == 'running':
                        job['message'] = '正在取消'
                    else:
                        self._discard(job)
                        job.update(state='cancelled', message='已取消')
                else:
                    raise ValueError('任务状态已变化，请刷新。')
        return {'ok': True}

    def _run(self):
        while True:
            with self._lock:
                job = next((j for j in self._jobs.values() if j['state'] == 'waiting'), None)
                if self._paused or job is None:
                    self._worker = None
                    return
                acquired = job['_busy'].acquire(False)
                if acquired:
                    job.update(state='running', message='正在载入')
            if not acquired:
                time.sleep(.25)
                continue
            try:
                note = self._process(job)
                state = 'done'
            except InterruptedError:
                state, note = 'cancelled', '已取消，已完成的步骤仍保留'
            except ValueError as exc:
                state, note = 'error', str(exc)
            except Exception:
                logging.exception('Queued import')
                state, note = 'error', '处理失败，请检查格式、磁盘空间和模型。'
            finally:
                job['_busy'].release()
            with self._lock:
                if state == 'error' and job['_cancel'].is_set():
                    state, note = 'cancelled', '已取消，已完成的步骤仍保留'
                if state != 'error':
                    self._discard(job)
                job.update(state=state, message=note, progress=100 if state == 'done' else 0)

    def _process(self, job):
        import demand
        import lyrics

        def report(p, text):
            with self._lock:
                if job['_cancel'].is_set():
                    raise InterruptedError
                job.update(progress=round(p), message=text)

        lib, src, kind = job['_lib'], job['_path'], job['kind']
        scale = .65 if kind else 1.
        uid = job['id']
        if uid:
            # The audio phase committed before a lyrics failure. Re-importing
            # here would silently restore a subsequently removed song.
            if not catalog.visible(lib / uid) or catalog.song(catalog.read(lib), uid) != job['_ids']['quality']:
                raise ValueError('歌曲已移除或关联已变化，请在曲库确认后再试。')
        else:
            report(0, '读取音频')
            uid = demand.add(lib, src, job['name'], job['mode'], job['_ids'],
                             lambda p, m: report(p*scale, m), job['_pitch'])
            with self._lock:
                job['id'] = uid
                try:
                    size = src.stat().st_size
                    src.unlink()
                    job['_size'] -= size
                except OSError:
                    logging.warning('原曲暂存将在任务结束时清理。')
        if kind:
            report(65, '准备歌词')
            folder = lib / uid
            if catalog.lyric_file(folder).is_file() and not job['_replace']:
                return '已完成，保留已有歌词'
            raw = src.with_suffix('.text').read_bytes() if kind != 'auto' else b''
            lyrics.create(folder, kind, raw, lambda p, m: report(65+p*.35, m), job['_method'])
        return '已完成'
