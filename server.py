import sys,os,json,re,time,threading,webbrowser,logging,tempfile,shutil,hashlib
import catalog
from import_queue import ImportQueue
from pathlib import Path
from urllib.parse import urlsplit,parse_qs,quote
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from http.client import HTTPConnection

ROOT=Path(__file__).resolve().parent
LIB=ROOT/'library'
LIB.mkdir(exist_ok=True)
PORT=18327
HOST='127.0.0.1'
BASE=f'http://{HOST}:{PORT}'
logging.basicConfig(filename=ROOT/'log.txt',level=logging.INFO,encoding='utf8',format='%(asctime)s %(message)s')
state={'status':'idle'}
lock=threading.Lock()
stop=threading.Event()
last=time.monotonic()
busy=threading.Lock()
imports=ImportQueue()
preview_slots = threading.BoundedSemaphore(4)
pdf_slot = threading.BoundedSemaphore(1)

class QueueSlot:
    """Leave time for the next foreground request without holding a lock
    for a tab that may already have been closed. Only queue workers use this.
    """
    def __init__(self, mutex):
        self._mutex = mutex
        self._until = 0.

    def defer(self, seconds):
        # Called by the foreground worker while it owns the same mutex.
        self._until = time.monotonic() + seconds

    def acquire(self, blocking=False):
        if not self._mutex.acquire(blocking):
            return False
        if time.monotonic() < self._until:
            self._mutex.release()
            return False
        return True

    def release(self):
        self._mutex.release()

queue_slot = QueueSlot(busy)

def update(**kwargs):
    with lock:state.update(kwargs)
def progress(p,msg):
    if stop.is_set():raise InterruptedError
    update(progress=round(p,1),message=msg)
def worker(src,name,mode,ids,pitch=True,existing=None,with_lyrics=False):
    try:
        import demand
        if existing:
            uid=demand.append(LIB,existing,mode,progress,pitch)
        else:
            uid=demand.add(LIB,src,name,mode,ids,progress,pitch)
        if with_lyrics:
            queue_slot.defer(10)
        update(status='done',progress=100,message='已完成',id=uid)
    except InterruptedError:update(status='idle',message='已取消')
    except ValueError as e:update(status='error',message=str(e))
    except Exception:
        logging.exception('Processing failed')
        update(status='error',message='处理失败，请查看 log.txt 或重试。')
    finally:
        busy.release()
        if src:src.unlink(missing_ok=True)

def lyric_worker(folder,kind,raw,method):
    try:
        from lyrics import create
        create(folder,kind,raw,progress,method)
        update(status='done',progress=100,message='歌词已就绪',id=folder.name)
    except InterruptedError:
        update(status='idle',message='已取消')
    except Exception as e:
        logging.exception('Lyric processing')
        update(status='error',message=str(e) if isinstance(e,ValueError) else '歌词处理失败，请检查格式或查看 log.txt。')
    finally:
        busy.release()

class Handler(BaseHTTPRequestHandler):
    def analyze_take(self):
        from recording import analyze, MIN_BYTES, MAX_BYTES
        try:
            size=int(self.headers.get('Content-Length') or 0)
        except ValueError:
            size=0
        if not MIN_BYTES<=size<=MAX_BYTES or self.headers.get_content_type()!='audio/wav':
            return self.data({'message':'请选择 0.08 至 125 秒的单声道 WAV 录音。'},400)
        if not busy.acquire(False):
            return self.data({'message':'分析任务正在运行，完成后可重试录音分析。'},409)
        try:
            self.connection.settimeout(30)
            raw=self.rfile.read(size)
            if len(raw)!=size:raise ValueError('录音传输不完整。')
            result=analyze(raw)
            if self.headers.get('X-More-Parts')=='1':
                queue_slot.defer(5)
            else:
                queue_slot.defer(0)
        except ValueError as e:
            return self.data({'message':str(e)},400)
        except Exception:
            logging.exception('Pitch analysis failed')
            return self.data({'message':'录音分析失败，可保留录音后重试。'},500)
        finally:
            busy.release()
        self.data(result)

    def lyric_tool(self, action):
        # Preview, reading correction and PDF export never modify a library.
        slot = pdf_slot if action == 'pdf' else preview_slots
        if not slot.acquire(False):
            return self.data({'message':'当前请求较多，请稍后重试。'}, 429)
        try:
            import web_import
            self.connection.settimeout(20)
            size = int(self.headers.get('Content-Length') or 0)
            if not 0 < size <= (16384 if action == 'preview' else 12*1024**2):
                raise ValueError('请求内容为空或过长。')
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError('歌词请求无效。')
            if action != 'pdf':
                return self.data(web_import.preview(body, fetch_page=action=='preview'))
            import lyric_pdf
            if 'id' in body:
                uid = body['id']
                if not isinstance(uid, str) or not re.fullmatch('[a-f0-9]{24}', uid) or not catalog.visible(LIB/uid):
                    raise ValueError('歌曲已移除，请重新打开曲库。')
                folder = LIB/uid
                path = catalog.lyric_file(folder)
                if not path.is_file():
                    raise ValueError('请先导入歌词。')
                doc = json.loads(path.read_text('utf8'))
                if body.get('revision') != doc.get('revision'):
                    raise ValueError('歌词已变化，请刷新后重新导出。')
                meta = doc.get('origin', {})
                title = meta.get('title') or Path(json.loads((folder/'info.json').read_text('utf8'))['name']).stem
                artist, rows = meta.get('artist', ''), doc['rows']
            else:
                page = web_import.validate(body, manual=not body.get('url'))
                title, artist, rows = page['title'] or '歌詞', page['artist'], page['lines']
            data = lyric_pdf.render(title, artist, rows)
            self.headers_out(200,'application/pdf',len(data),{'Content-Disposition':'attachment; filename="lyrics.pdf"'})
            self.wfile.write(data)
        except ConnectionError:
            return
        except (ValueError, RuntimeError) as e:
            return self.data({'message':str(e)},400)
        except ModuleNotFoundError:
            return self.data({'message':'缺少组件，请运行 start.cmd 更新本机依赖。'},500)
        except Exception:
            logging.exception('Lyric preview or PDF failed')
            return self.data({'message':'无法处理歌词，请检查网址、网络、文字或本机日文字体。'},500)
        finally:
            slot.release()

    def lyric_post(self,uid,kind,method):
        folder=LIB/uid
        if not (folder/'info.json').exists():return self.send_error(404)
        n=int(self.headers.get('Content-Length') or 0)
        if method not in ('quality','fast') or not 0<=n<=12*1024**2 or kind not in ('pdf','lrc','txt','auto','save','realign','web','manual'):
            return self.data({'message':'仅支持 12 MB 以内的 PDF、LRC、TXT。'},400)
        if not busy.acquire(False):return self.data({'message':'请等待当前任务完成。'},409)
        try:
            if not catalog.visible(folder):raise ValueError('该版本已移除，请先恢复。')
            self.connection.settimeout(45)
            raw=self.rfile.read(n)
            if kind in ('web','manual'):
                import lyrics
                payload = json.loads(raw)
                if not isinstance(payload,dict):
                    raise ValueError('请先预览歌词。')
                lyrics._check_version(folder, payload.get('expected'))
            if kind in ('save','realign'):
                import lyrics
                body=json.loads(raw)
                if not isinstance(body,dict):raise ValueError('歌词数据无效。')
                doc=lyrics.save(folder,body) if kind=='save' else lyrics.realign(folder,body)
            else:
                stop.clear()
                queue_slot.defer(0)
                update(status='running',job='lyrics',progress=0,name='歌词练习',message='准备歌词',id=uid)
                threading.Thread(target=lyric_worker,args=(folder,kind,raw,method),daemon=True).start()
                doc={'ok':True}
        except Exception as e:
            busy.release()
            return self.data({'message':str(e) if isinstance(e,ValueError) else '歌词保存失败'},400)
        if kind in ('save','realign'):busy.release()
        self.data(doc)
    def log_message(self,*a):pass
    def allowed(self):
        return self.headers.get('Host')==f'{HOST}:{PORT}' and self.headers.get('Origin',BASE)==BASE and self.headers.get('Sec-Fetch-Site','none') in ('same-origin','none')
    def headers_out(self,code,mime,size,extra={}):
        self.send_response(code)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(size))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
        for k,v in extra.items():self.send_header(k,v)
        self.end_headers()
    def data(self,d,code=200):
        b=json.dumps(d,ensure_ascii=False).encode()
        try:
            self.headers_out(code,'application/json; charset=utf-8',len(b))
            self.wfile.write(b)
        except ConnectionError:
            pass  # The user can close a preview before the response arrives.
    def do_POST(self):
        if not self.allowed() or self.headers.get('X-VocalScope')!='1':return self.send_error(403)
        url=urlsplit(self.path); q=parse_qs(url.query)
        if url.path in ('/queue','/queue/add'):
            try:
                self.connection.settimeout(120)
                length=int(self.headers.get('Content-Length') or 0)
                if url.path=='/queue/add':
                    result=imports.enqueue(LIB,queue_slot,self.rfile,{k:v[0] for k,v in q.items()},length)
                else:
                    if not 0<length<=1024:raise ValueError('任务请求无效。')
                    body=json.loads(self.rfile.read(length))
                    if not isinstance(body,dict):raise ValueError('任务请求无效。')
                    result=imports.control(body)
                return self.data(result)
            except ValueError as exc:return self.data({'message':str(exc)},400)
            except OSError:return self.data({'message':'暂存文件失败，请检查磁盘空间。'},400)
        if url.path=='/recording/analyze':return self.analyze_take()
        if url.path in ('/lyrics/preview', '/lyrics/prepare', '/lyrics/pdf'):
            return self.lyric_tool(url.path.rsplit('/',1)[-1])
        m=re.fullmatch(r'/lyrics/([a-f0-9]{24})',url.path)
        if m:return self.lyric_post(m[1],q.get('kind',[''])[0],q.get('method',['quality'])[0])
        m=re.fullmatch(r'/append/([a-f0-9]{24})',url.path)
        if m:
            mode=q.get('mode',['quality'])[0]
            if mode not in catalog.MODES or not catalog.visible(LIB/m[1]):
                return self.data({'message':'歌曲或模式无效。'},400)
            if not busy.acquire(False):return self.data({'message':'请等待当前任务完成。'},409)
            stop.clear()
            update(status='running',job='append',message='正在读取曲库原曲',progress=0,id='',name='追加分析')
            threading.Thread(target=worker,args=(None,None,mode,None,q.get('pitch',['1'])[0]!='0',m[1]),daemon=True).start()
            return self.data({'ok':True})
        if url.path=='/library':
            if not busy.acquire(False):return self.data({'message':'有分析任务正在进行，请稍后再试。'},409)
            try:
                self.connection.settimeout(10)
                size=int(self.headers.get('Content-Length') or 0)
                if not 0<size<=2048:raise ValueError('请求长度无效。')
                body=json.loads(self.rfile.read(size))
                if not isinstance(body,dict):raise ValueError('请求格式无效。')
                if body.get('action')=='clear':
                    from features import clear
                    clear(LIB,body)
                else:catalog.change(LIB,body)
            except ValueError as e:return self.data({'message':str(e)},400)
            except OSError:
                logging.exception('Library change')
                return self.data({'message':'文件可能正在使用，请关闭其他播放页面后重试。'},409)
            finally:busy.release()
            return self.data({'ok':True})
        if url.path=='/cancel':
            stop.set()
            return self.data({})
        if url.path!='/analyze':return self.send_error(404)
        length=int(self.headers.get('Content-Length') or 0)
        name=q.get('name',['audio'])[0][:220]
        mode=q.get('mode',['original'])[0]
        if mode not in ('original','quality','fast','solo') or not 0<length<=1024**3:return self.data({'message':'请选择 1 GB 以内的音频。'},400)
        if not busy.acquire(False):return self.data({'message':'已有任务在运行。'},409)
        stop.clear()
        update(status='running',job='audio',message='读取音乐文件',progress=0,id='',name=name)
        path=None
        try:
            h=hashlib.sha256()
            self.connection.settimeout(60)
            with tempfile.NamedTemporaryFile(dir=LIB,delete=False,suffix='.audio') as tmp:
                path=Path(tmp.name)
                while length:
                    b=self.rfile.read(min(1024*512,length))
                    if not b:raise IOError()
                    tmp.write(b);h.update(b);length-=len(b)
            ids=catalog.keys(h)
            repair=q.get('repair',[''])[0]
            if repair:
                import demand
                try:
                    demand.check_repair(LIB,repair,ids)
                except ValueError as e:
                    path.unlink(missing_ok=True)
                    update(status='error',message=str(e))
                    busy.release()
                    return self.data({'message':str(e)},400)
                mode='original'
            threading.Thread(target=worker,args=(path,name,mode,ids,q.get('pitch',['1'])[0]!='0'),
                             kwargs={'with_lyrics':q.get('lyrics')==['1']},daemon=True).start()
        except Exception:
            if path:path.unlink(missing_ok=True)
            busy.release()
            update(status='error',message='文件读取失败')
            return self.data({'message':'文件读取失败'},400)
        self.data({'ok':True})
    def do_GET(self):
        global last
        if not self.allowed():return self.send_error(403)
        last=time.monotonic()
        u=urlsplit(self.path); path=u.path
        if path=='/favicon.ico':
            return self.headers_out(204,'image/x-icon',0)
        if path=='/status':
            with lock:d=dict(state)
            return self.data(dict(d,app='UtaStudio',libraryVersion=4))
        if path=='/queue':return self.data(imports.snapshot())
        lyric=re.fullmatch(r'/lyrics/([a-f0-9]{24})',path)
        if lyric:
            if not catalog.visible(LIB/lyric[1]):return self.send_error(404)
            q=parse_qs(u.query)
            if q.get('timing')==['1']:
                from lyrics import timing_wave
                try:
                    result=timing_wave(LIB/lyric[1],float(q['a'][0]),float(q['b'][0]))
                except (KeyError,ValueError,OverflowError,OSError,RuntimeError):
                    return self.data({'message':'无法读取这段波形。'},400)
                return self.data(result)
            file=catalog.lyric_file(LIB/lyric[1])
            return self.data(json.loads(file.read_text('utf8')) if file.exists() else {'rows':[]})
        if path=='/library':
            return self.data(catalog.items(LIB,include_removed=u.query=='all=1'))
        virtual=None
        if path in ('/','/app.js','/style.css','/practice.js','/practice.css','/library.js','/library.css','/tasks.css','/tasks.js','/sound.js','/melody.js','/studio.css','/SignalsmithStretch.js',
                    '/recording.js','/recording.css','/compare.js','/capture.js','/resume.js','/timing.js',
                    '/shortcuts.js','/shortcuts.css','/batch.js','/review.js','/drill.js','/take-tools.js','/report.js',
                    '/training.css','/live-pitch.js','/voice.js','/voice.css','/web-lyrics.js','/web-lyrics.css'):
            f=ROOT/'ui'/('index.html' if path=='/' else path[1:])
        else:
            m=re.fullmatch(r'/music/([a-f0-9]{24})/(cover|data\.json|(?:mix|vocals|backing|mixer)\.wav|(?:vocals|backing)\.flac|(?:pitch|notes)\.csv)',path)
            if not m:return self.send_error(404)
            if not catalog.visible(LIB/m[1]):return self.send_error(404)
            folder=LIB/m[1]
            f=folder/m[2]
            try:spec=catalog.audio_spec(folder)
            except (ValueError,OSError,KeyError):
                return self.data({'message':'原曲索引异常，请在曲库中检查。'},409)
            if f.name=='cover':
                import artwork
                cover=artwork.load(catalog.original(folder,spec)) if spec else None
                if not cover:return self.headers_out(204,'application/octet-stream',0)
                mime,data=cover
                self.headers_out(200,mime,len(data))
                try:self.wfile.write(data)
                except (BrokenPipeError,ConnectionError):pass
                return
            if f.name=='data.json':
                from features import flags,player_data
                d=player_data(folder)
                return self.data(dict(d,hasFlac=bool(spec),songId=catalog.song(catalog.read(LIB),folder.name),**flags(folder)))
            if f.name=='mixer.wav':
                import audio_store
                tracks=[audio_store.path_for(folder,key) for key in ('vocals','backing')]
                if not all(t.is_file() for t in tracks):return self.send_error(404)
                frames=audio_store.pair_frames(tracks)
                if not frames:return self.send_error(409)
                virtual='mixer'
                f=tracks[0]
            elif spec and f.suffix in ('.wav','.flac'):
                import audio_store
                track=f.stem
                if f.suffix=='.wav':virtual=spec
                f=audio_store.path_for(folder,track)
                if not virtual and f.suffix!='.flac':return self.send_error(404)
        if not f.is_file():return self.send_error(404)
        size=68+frames*12 if virtual=='mixer' else 44+virtual['frames']*6 if virtual else f.stat().st_size
        more={'Accept-Ranges':'bytes'}
        if virtual!='mixer' and u.query=='download' and path.startswith('/music/') and Path(path).suffix in ('.wav','.flac','.csv'):
            info=json.loads((folder/'info.json').read_text(encoding='utf8'))
            title=Path(info['name']).stem[:90]+'_'+Path(path).name
            more['Content-Disposition']="attachment; filename*=UTF-8''"+quote(title,safe='')
        lo,hi=0,size-1
        request=self.headers.get('Range','')
        code=200
        if request:
            m=re.fullmatch('bytes=([0-9]*)-([0-9]*)',request)
            if not m or not (m[1] or m[2]):return self.send_error(416)
            if m[1]:
                lo=int(m[1]);hi=min(hi,int(m[2] or hi))
            else:lo=max(0,size-int(m[2]))
            if lo>hi:return self.send_error(416)
            more['Content-Range']=f'bytes {lo}-{hi}/{size}';code=206
        if virtual:
            self.headers_out(code,'audio/wav',hi-lo+1,more)
            try:
                stream=(audio_store.mixer_range(tracks,frames,lo,hi) if virtual=='mixer'
                        else audio_store.wave_range(f,virtual,track,lo,hi))
                for chunk in stream:self.wfile.write(chunk)
            except (BrokenPipeError,ConnectionError):pass
            return
        mime={'.flac':'audio/flac','.wav':'audio/wav','.csv':'text/csv','.json':'application/json','.js':'text/javascript','.css':'text/css','.html':'text/html'}[f.suffix]
        self.headers_out(code,mime,hi-lo+1,more)
        with f.open('rb') as stream:
            stream.seek(lo)
            remaining=hi-lo+1
            try:
                while remaining:
                    chunk=stream.read(min(remaining,262144))
                    if not chunk:break
                    self.wfile.write(chunk);remaining-=len(chunk)
            except (BrokenPipeError,ConnectionError):pass

class LocalServer(ThreadingHTTPServer):
    # On Windows SO_REUSEADDR permits two listeners on the same address.
    allow_reuse_address = os.name != 'nt'
    def server_bind(self):
        if os.name == 'nt':
            import socket
            self.socket.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        super().server_bind()

def main():
    global last
    target=BASE+('/#library' if '--library' in sys.argv else '')
    if '--import' in sys.argv:target=BASE+'/#import'
    if '--practice' in sys.argv:
        uid=sys.argv[sys.argv.index('--practice')+1]
        if re.fullmatch('[a-f0-9]{24}',uid):target+='/#practice/'+uid
    try:server=LocalServer((HOST,PORT),Handler)
    except OSError:
        c=HTTPConnection(HOST,PORT,timeout=2);c.request('GET','/status')
        if json.load(c.getresponse()).get('app')!='UtaStudio':raise RuntimeError('端口被占用')
        if '--quiet' not in sys.argv:os.startfile(target)
        return
    if '--quiet' not in sys.argv:os.startfile(target)
    server.timeout=2
    while time.monotonic()-last<300 or busy.locked() or imports.active():
        server.handle_request()
        if busy.locked():last=time.monotonic()
    server.server_close()

if __name__=='__main__':
    try:main()
    except Exception as e:
        logging.exception('Startup')
        if '--quiet' in sys.argv:raise
        import ctypes
        ctypes.windll.user32.MessageBoxW(0,'启动失败，请查看 log.txt\n'+str(e),'UtaStudio',16)
