"""模型按功能单独安装。播放、变调和 LRC 练习不需要下载模型。"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent / 'models'
GROUPS = {
    'pitch': ['rmvpe.onnx'],
    'fast': ['Kim_Vocal_2.onnx'],
    'quality': ['quality.onnx', 'bs_roformer_ep317_sdr12.9755.onnx.data'],
    'align': ['kana.json', 'kana.onnx', 'phones.vocab.json', 'phones.onnx'],
    'dictation': ['kotoba/' + f for f in (
        'config.json', 'preprocessor_config.json', 'tokenizer.json', 'vocabulary.json', 'model.bin')],
}


def missing(groups):
    """Check the files actually loaded, including the merged separation model."""
    absent = {}
    for group in dict.fromkeys(groups):
        names = ['quality-full.onnx'] if group == 'quality' else GROUPS[group]
        files = [name for name in names if not (ROOT / name).is_file() or not (ROOT / name).stat().st_size]
        if files:
            absent[group] = files
    return absent


def require_all(groups):
    absent = missing(groups)
    if absent:
        files = '、'.join(name for names in absent.values() for name in names)
        command = '.venv\\Scripts\\python.exe models.py ' + ' '.join(absent)
        raise ValueError(f'缺少模型 {files}。请在程序目录运行 {command} ，完成后重试。也可先只导入原曲和 LRC。')


def require(group):
    require_all([group])
