"""Finite export checks and bound scene/transition samples, no publication."""
import hashlib
import json
import pathlib
import subprocess
import sys
import wave

import numpy as np

from PIL import Image, ImageDraw

ROOT=pathlib.Path(__file__).resolve().parent
OUT=ROOT/'output'
media=pathlib.Path(sys.argv[1]).resolve()
captioned=media.with_name(media.stem+'-captioned.mp4')
review=OUT/'quality-frames';review.mkdir(exist_ok=True)
def ffmpeg(args, **kwargs):
    return subprocess.run(['ffmpeg','-nostdin','-y',*args],check=True,**kwargs)
def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()
probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(media)]))
video=next(s for s in probe['streams'] if s['codec_type']=='video')
audio=next(s for s in probe['streams'] if s['codec_type']=='audio')
assert (video['width'],video['height'],video['r_frame_rate'],int(video['nb_frames']))==(1920,1080,'30/1',3600)
assert abs(float(probe['format']['duration'])-120)<.025 and audio['codec_name']=='aac'
burned_probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(captioned)]))
burned_video=next(s for s in burned_probe['streams'] if s['codec_type']=='video')
assert (burned_video['width'],burned_video['height'],burned_video['r_frame_rate'],int(burned_video['nb_frames']))==(1920,1080,'30/1',3600)
assert abs(float(burned_probe['format']['duration'])-120)<.025
def audio_packets(path):
    result=ffmpeg(['-v','error','-i',str(path),'-map','0:a:0','-c:a','copy','-f','adts','-'],capture_output=True)
    return hashlib.sha256(result.stdout).hexdigest()
audio_packet_hash=audio_packets(media)
assert audio_packet_hash==audio_packets(captioned), 'Caption burn altered the narration/audio stream'
ffmpeg(['-v','error','-i',str(media),'-f','null','-'])
ffmpeg(['-v','error','-i',str(captioned),'-f','null','-'])
measured=ffmpeg(['-v','info','-i',str(media),'-af','loudnorm=I=-16:TP=-1:LRA=11:print_format=json','-f','null','-'],capture_output=True,text=True)
log=measured.stderr;levels=json.loads(log[log.rfind('{'):log.rfind('}')+1])
(OUT/'loudness-final.json').write_text(json.dumps(levels,indent=2))
assert abs(float(levels['input_i'])+16)<=.5, 'Integrated loudness outside target tolerance'
assert float(levels['input_tp'])<=-1, 'True peak exceeds -1dBTP target'
beats=[4,23,34,48,64,78,91,116]
cuts=[499,858,1233,1670,2115,2523,2980]
samples=beats+[(frame+delta)/30 for frame in cuts for delta in (-1,0,1)]
for time in samples:
    ffmpeg(['-v','error','-ss',f'{time:.9f}','-i',str(captioned),'-frames:v','1',str(review/f'frame-{time:.4f}.png')])
sheet=Image.new('RGB',(1920,640),'#11130f');draw=ImageDraw.Draw(sheet)
for index,time in enumerate(beats):
    im=Image.open(review/f'frame-{time:.4f}.png').resize((480,270))
    x,y=(index%4)*480,(index//4)*320;sheet.paste(im,(x,y));draw.text((x+14,y+281),f'{time:.2f}s',fill='#c9ff57')
sheet.save(review/'scenes.jpg')
transitions=Image.new('RGB',(1440,7*295),'#11130f');draw=ImageDraw.Draw(transitions)
for row,cut in enumerate(cuts):
    for col,delta in enumerate((-1,0,1)):
        t=(cut+delta)/30;im=Image.open(review/f'frame-{t:.4f}.png').resize((480,270));transitions.paste(im,(col*480,row*295));draw.text((col*480+12,row*295+276),f'{t:.4f}s',fill='#c9ff57')
transitions.save(review/'transitions.jpg')
ffmpeg(['-v','error','-i',str(captioned),'-vf','scale=960:540,fps=12','-c:v','libx264','-preset','fast','-crf','24','-c:a','copy','-movflags','+faststart',str(OUT/'review-video.mp4')])
ffmpeg(['-v','error','-i',str(media),'-vn','-ac','1','-ar','24000','-c:a','pcm_s16le',str(OUT/'review-audio.wav')])
def read_samples(path):
    with wave.open(str(path),'rb') as source:
        assert source.getframerate()==24000 and source.getnchannels()==1 and source.getsampwidth()==2
        return np.frombuffer(source.readframes(source.getnframes()),dtype='<i2').astype(np.float32)
original=read_samples(OUT/'narration.wav')
exported=read_samples(OUT/'review-audio.wav')[36000:36000+len(original)]
correlation=float(np.corrcoef(original,exported)[0,1])
assert correlation>.95, 'Exported speech does not match the documented1.5s placement'
receipt={'master':{'path':str(media),'sha256':digest(media)},'captioned':{'path':str(captioned),'sha256':digest(captioned)},
         'narration_mapping':{'offset_seconds':1.5,'waveform_correlation':correlation,'minimum_accepted':.95},'full_decode':'both exports completed without errors','probe':probe,'captioned_probe':burned_probe,'shared_aac_packets_sha256':audio_packet_hash,'measured_audio':levels,
         'targets':{'integrated_lufs':-16,'tolerance_lu':.5,'maximum_dbtp':-1},'sample_times':samples,
         'review_video':{'sha256':digest(OUT/'review-video.mp4'),'purpose':'Actual-media model review, picture reduced to960x540/12fps; complete exported AAC copied unchanged'},
         'review_audio':{'sha256':digest(OUT/'review-audio.wav'),'purpose':'Actual exported audio, downsampled to24kHz mono for ASR'}}
(OUT/'technical-validation.json').write_text(json.dumps(receipt,indent=2))
print('Full decode, dimensions,3600 frames,120 seconds and audio targets PASS; samples/proxies ready.')
