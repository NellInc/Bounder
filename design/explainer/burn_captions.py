"""Measured-timing caption burn using a local alpha strip; no libass required."""
import math
import pathlib
import subprocess

from PIL import Image, ImageDraw, ImageFont
from captions import parse_srt, verify

ROOT=pathlib.Path(__file__).resolve().parent
OUT=ROOT/'output'
FPS=30

def burn(media, output):
    verify(check_final_media=False)
    folder=OUT/'caption-layer';folder.mkdir(exist_ok=True)
    font=ImageFont.truetype('/System/Library/Fonts/Avenir Next.ttc',40,index=5)
    empty=folder/'empty.png';Image.new('RGBA',(1920,160),(0,0,0,0)).save(empty)
    entries=[];cursor=0
    def entry(path, frames):
        if frames>0:entries.append(f"file '{path}'\nduration {frames/FPS:.9f}\n")
    for cue in parse_srt(OUT/'bounder.srt'):
        start,end=round(cue['start']*FPS),round(cue['end']*FPS)
        assert start>=cursor and end>start
        entry(empty,start-cursor)
        image=Image.new('RGBA',(1920,160),(0,0,0,0));draw=ImageDraw.Draw(image)
        lines=cue['lines'];width=max(draw.textlength(line,font=font) for line in lines)
        height=len(lines)*46;y=160-30-height
        draw.rounded_rectangle((960-width/2-19,y-10,960+width/2+19,y+height+10),radius=9,fill=(17,19,15,205))
        for row,line in enumerate(lines):
            draw.text((960-draw.textlength(line,font=font)/2,y+row*46),line,font=font,fill=(233,236,230,255),anchor='lt')
        path=folder/f"cue-{cue['number']:02}.png";image.save(path);entry(path,end-start);cursor=end
    entry(empty,3600-cursor)
    listing=folder/'captions.ffconcat';listing.write_text('ffconcat version 1.0\n'+''.join(entries)+f"file '{empty}'\n")
    layer=folder/'caption-strip.mov'
    subprocess.run(['ffmpeg','-nostdin','-y','-v','error','-f','concat','-safe','0','-i',str(listing),
                    '-vf','fps=30','-frames:v','3600','-c:v','qtrle','-pix_fmt','argb',str(layer)],check=True)
    subprocess.run(['ffmpeg','-nostdin','-y','-v','error','-i',str(media),'-i',str(layer),
                    '-filter_complex','[0:v][1:v]overlay=0:920:format=auto[v]','-map','[v]','-map','0:a:0',
                    '-frames:v','3600','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p',
                    '-c:a','copy','-movflags','+faststart',str(output)],check=True)
    print('Caption layer burned, 41 cues, nearest-frame display quantization at30fps.',flush=True)

if __name__=='__main__':
    import sys
    burn(pathlib.Path(sys.argv[1]).resolve(),pathlib.Path(sys.argv[2]).resolve())
