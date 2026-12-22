"""按需从上游下载模型，校验 SHA-256 后再写入目标位置。"""
import argparse
import hashlib
from pathlib import Path
import shutil
import tempfile
import urllib.request
import zipfile
from model_files import GROUPS, ROOT

HF = 'https://huggingface.co/'
GITHUB = 'https://github.com/'
KANA = HF + 'juujika/wav2vec2-japanese-hiragana-onnx/resolve/abf0bd2a4c52bfcb958f2200508100007712cc09/'
PHONES = HF + 'mikasa0231/japanese-hubert-base-phoneme-ctc-v4-onnx/resolve/1d6391f253afc3cb43c1acf527f3018bd8d01419/'
BS = HF + 'xycld/BS-RoFormer-ONNX/resolve/f020228f4d25616c8ff4146c339c33687c0be43f/bs_roformer_ep317_sdr12.9755.onnx'
WHISPER = HF + 'kotoba-tech/kotoba-whisper-v2.0-faster/resolve/f44edd35eaeb2274e85ac7b31fb2c6f59ff1c4bc/'
RMVPE_ZIP = '72b7cfda722bd2697cab537b38ece2698dfe18d8f3487735608d62e82a583ed8'
FILES = {
    'rmvpe.onnx': (GITHUB + 'yxlllc/RMVPE/releases/download/230917/rmvpe-onnx.zip', 'bb00595b185fe7cf557a349356f6583e84aed18eb85edb69be1dfa513250f30f'),
    'Kim_Vocal_2.onnx': (GITHUB + 'TRvlvr/model_repo/releases/download/all_public_uvr_models/Kim_Vocal_2.onnx', 'ce74ef3b6a6024ce44211a07be9cf8bc6d87728cc852a68ab34eb8e58cde9c8b'),
    'quality.onnx': (BS, '357837834747cbf3cd680bfab33f9bfd08b99d493d8dfabc84b92e59e4fcfe73'),
    'bs_roformer_ep317_sdr12.9755.onnx.data': (BS + '.data', '3f3677f7ed3801f7415db4b4c900e6e81f4f41d5b4bc83c0bf899c353b2f9995'),
    'kana.onnx': (KANA + 'onnx/model.onnx', '979e87fbbcc9c333cc51addaec9c7ded03fed2513143b2962776f43882c5c98f'),
    'kana.json': (KANA + 'vocab.json', '90e85bcf553a51481efbb0a649866727ad889f2e9d4073958032fd8275e304b7'),
    'phones.onnx': (PHONES + 'phoneme_ctc.onnx', 'bd1e2e2459528f1c33be0e8fef98754334dbbad9c4403322667e2feca3b8c177'),
    'phones.vocab.json': (PHONES + 'vocab.json', '79aee312b56ec71c4b6a040be0ea5b80750b042445238336674fe931b15e420e'),
    'kotoba/config.json': (WHISPER + 'config.json', 'a9306624f5ec14270a014b647e5c316b6e03a662c369758d1b90697a7b0655b9'),
    'kotoba/preprocessor_config.json': (WHISPER + 'preprocessor_config.json', '7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711'),
    'kotoba/tokenizer.json': (WHISPER + 'tokenizer.json', 'f70c9740a90657b489cf05b0fa0605c1d497db542f11a70a8cc80a025c94c7d8'),
    'kotoba/vocabulary.json': (WHISPER + 'vocabulary.json', 'c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1'),
    'kotoba/model.bin': (WHISPER + 'model.bin', '60d2bc2e33de9d43f2745be09caefe1161acab670f6796d4a750d8d848382b36'),
}


def check(path, expected):
    with path.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != expected:
            raise ValueError(f'{path.name} 校验失败。已有文件请先移到别处再试。')


def install(name):
    url, expected = FILES[name]
    dest = ROOT / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        check(dest, expected)
        print('已校验', name)
        return
    print('正在下载', name, flush=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        path = Path(tmp) / dest.name
        download = path.with_suffix('.zip') if name == 'rmvpe.onnx' else path
        with urllib.request.urlopen(url, timeout=120) as resp, download.open('wb') as f:
            shutil.copyfileobj(resp, f, 1024 * 1024)
        if name == 'rmvpe.onnx':
            check(download, RMVPE_ZIP)
            with zipfile.ZipFile(download) as z:
                member, = [m for m in z.namelist() if m.lower().endswith('.onnx')]
                with z.open(member) as src, path.open('wb') as dst:
                    shutil.copyfileobj(src, dst)
        check(path, expected)
        path.rename(dest)
        print('已安装', name)


def prepare_quality():
    # 推理运行库在形状推断时需要读取外部张量，先合成独立的模型。
    import onnx
    dest = ROOT / 'quality-full.onnx'
    if dest.exists():
        check(dest, 'bf6a8fc8ce49e7ec96778ad07abb5b1b72870611f54b631a8fcf338872218afe')
        return
    print('正在合并精细分离模型，请稍候。', flush=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        model = onnx.load(str(ROOT / 'quality.onnx'), load_external_data=True)
        out = Path(tmp) / dest.name
        onnx.save(model, str(out))
        check(out, 'bf6a8fc8ce49e7ec96778ad07abb5b1b72870611f54b631a8fcf338872218afe')
        out.rename(dest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('groups', nargs='+', choices=[*GROUPS, 'all'])
    args = parser.parse_args()
    try:
        for group in (GROUPS if 'all' in args.groups else dict.fromkeys(args.groups)):
            for name in GROUPS[group]:
                install(name)
            if group == 'quality':
                prepare_quality()
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        raise SystemExit(f'安装未完成，请检查网络和磁盘空间，或参考模型说明手动安装。{exc}')
