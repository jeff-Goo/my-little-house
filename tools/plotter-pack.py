from pathlib import Path
from zipfile import ZipFile,ZIP_DEFLATED
import shutil
import sys
r=Path(sys.argv[1]) if len(sys.argv)>1 else Path('.cowork-runs/round3')
out=Path('output/plotter')
out.mkdir(exist_ok=True,parents=True)
(r/'proofs').mkdir(exist_ok=True)
guide="""暮光花钟  /  四幅可以改写的画
打开小屋 arcade/index.html，按 H 进入编程室，点右边的屏幕。
也可以按 E 打开笔记，再点「画笔实验室」。

解压后点「打开指令」，选 01 至 04 中的一份 TXT，确认替换草稿，再点「运行」。
「复位」回到画面起点。「恢复示例」会换回当前标签原来的范例。
「导出 PNG」保存当前画面，所以想留完整图案的话请等到运行完成。
「保存指令」保存编辑框里的文字。刷新或关闭浏览器前请检查文件是否已下载。
有语法错误的草稿也能保存。如无法直接打开，可用文本编辑器复制到画笔里再修改。

每幅图的 PNG 均为小屋画笔实际导出的 1080 × 1080 图像。
01 玉莲方阵    改变一组正方形的边长，另一组会露出来。
02 琥珀星环    把第二组的边长从 70 改为 90。
03 星轨织锦    把外围星星的边长从 28 改为 18。
04 暮光花钟    保留外圈 12 颗星，试着让花瓣数量从 24 变成 18，间隔从 15 度变为 20 度。
"""
src=r/'extended-final'
files=[src/(name+suffix) for name in ['01-玉莲方阵','02-琥珀星环','03-星轨织锦','04-暮光花钟'] for suffix in ['.png','.txt']]
assert all(f.is_file() and not f.is_symlink() for f in files)
dest=out/'画笔实验室-示例.zip'
with ZipFile(dest,'w',ZIP_DEFLATED) as z:
    for f in files:z.write(f,f.name)
    z.writestr('使用说明.txt',guide)
with ZipFile(dest) as z:
    assert z.testzip()==None
    for f in files:
        assert z.read(f.name)==f.read_bytes()
        (r/'proofs'/f.name).write_bytes(z.read(f.name))
for f in files:
    if f.name.startswith('04'):shutil.copyfile(f,out/f.name)
