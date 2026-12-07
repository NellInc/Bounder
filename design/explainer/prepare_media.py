"""Local media preparation for the deterministic HTML composition."""
import json
import pathlib
import shutil
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / 'output'
DEST = OUT / 'hyperframes' / 'media'
DEST.mkdir(parents=True, exist_ok=True)

def run(args):
    subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', *args], check=True)

for name in ('video-open', 'video-robot', 'video-close'):
    shutil.copy2(OUT / (name + '.mp4'), DEST / (name + '.mp4'))
    run(['-sseof', '-0.05', '-i', str(OUT / (name + '.mp4')), '-frames:v', '1', str(DEST / (name + '-end.png'))])
for source, name, seconds in [
    (OUT / 'manim/videos/manim_authority/1080p30/NarrowingAuthority.mp4', 'authority', 359/30),
    (OUT / 'guardian.mp4', 'guardian', 437/30),
]:
    if not source.exists():
        print('Pending:', source)
        continue
    duration = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(source)]))
    run(['-i', str(source), '-vf', f'setpts={seconds/duration}*PTS,fps=30,scale=1920:1080', '-an', '-t', str(seconds), '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', str(DEST / (name + '.mp4'))])
shutil.copy2(ROOT / 'references/laboratory.png', DEST / 'laboratory.png')
repo = ROOT.parents[1]
shutil.copy2(repo / 'assets/fonts/open-sans-condensed-latin.woff2', DEST / 'display.woff2')
shutil.copy2(repo / 'assets/fonts/OFL.txt', DEST / 'OFL.txt')
shutil.copy2(repo / 'tmp/explainer-tools/render/node_modules/gsap/dist/gsap.min.js', DEST / 'gsap.min.js')
wordmark = (repo / 'assets/bounder-wordmark.svg').read_text().replace('<path ', '<path fill="#e9ece6" ')
(DEST / 'wordmark.svg').write_text(wordmark)
print('Prepared media:', DEST)
