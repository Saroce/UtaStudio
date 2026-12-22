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


def require(group):
    for name in (['quality-full.onnx'] if group == 'quality' else GROUPS[group]):
        if not (ROOT / name).is_file():
            raise ValueError(f'缺少模型 {name}。请在程序目录运行 .venv\\Scripts\\python.exe models.py {group} ，完成后重试。')
