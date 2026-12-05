"""Build an editable OTIO timeline, then execute that exact timeline with ffmpeg."""
import argparse
import hashlib
import json
import pathlib
import subprocess

import opentimelineio as otio

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / 'output'
FPS = 30

def run(args, **kwargs):
    return subprocess.run(['ffmpeg', '-nostdin', '-y', *args], check=True, **kwargs)

def hash_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def external_clip(name, path, frames):
    duration = otio.opentime.RationalTime(frames, FPS)
    return otio.schema.Clip(name=name,
        media_reference=otio.schema.ExternalReference(target_url=str(path.resolve())),
        source_range=otio.opentime.TimeRange(otio.opentime.RationalTime(0, FPS), duration))

def make_timeline(draft, reuse=False):
    master = OUT / 'bounder-motion.mp4'
    timings = json.loads((OUT / 'timing.json').read_text())
    scenes = OUT / 'scenes'
    scenes.mkdir(exist_ok=True)
    cache_path=OUT/'scene-generation.json'
    cache=json.loads(cache_path.read_text()) if reuse else {'master':hash_file(master),'timing':hash_file(OUT/'timing.json'),'clips':{}}
    if reuse and (cache['master']!=hash_file(master) or cache['timing']!=hash_file(OUT/'timing.json')):
        raise RuntimeError('Scene reuse does not match current picture and timing hashes.')
    timeline = otio.schema.Timeline(name='Bounder, a boundary for physical action')
    video = otio.schema.Track(name='Authored picture', kind=otio.schema.TrackKind.Video)
    for scene in timings['scenes']:
        start, end = round(scene['start'] * FPS), round(scene['end'] * FPS)
        filename = scenes / (scene['id'] + '.mp4')
        # Exact frame trims, never approximate packet/keyframe cuts.
        if not reuse:
            run(['-v','error','-i',str(master),'-vf',f'trim=start_frame={start}:end_frame={end},setpts=PTS-STARTPTS',
                 '-an','-frames:v',str(end-start),'-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p',str(filename)])
            cache['clips'][scene['id']]=hash_file(filename)
        elif cache['clips'][scene['id']]!=hash_file(filename):
            raise RuntimeError('A cached scene changed after its generation receipt.')
        clip = external_clip(scene['headline'], filename, end - start)
        clip.metadata.update({'chapter_id': scene['id'], 'narration': scene['narration'], 'grounding': scene['source']})
        video.append(clip)
    cache_path.write_text(json.dumps(cache,indent=2))
    timeline.tracks.append(video)
    narration = otio.schema.Track(name='Professor narration', kind=otio.schema.TrackKind.Audio)
    narration.append(otio.schema.Gap(duration=otio.opentime.RationalTime(1.5*48000,48000)))
    narration.append(otio.schema.Clip(name='Gemini expressive narration',
        media_reference=otio.schema.ExternalReference(target_url=str((OUT/'narration.wav').resolve())),
        source_range=otio.opentime.TimeRange(otio.opentime.RationalTime(0,48000),otio.opentime.RationalTime(111.96*48000,48000))))
    timeline.tracks.append(narration)
    if not draft:
        score_meta=json.loads((OUT/'score-preparation.json').read_text())
        music = otio.schema.Track(name=score_meta.get('provider','ElevenLabs')+' instrumental score', kind=otio.schema.TrackKind.Audio)
        music.append(external_clip('Quiet explanatory score',OUT/'score.wav',3600))
        timeline.tracks.append(music)
    timeline.metadata.update({'dimensions':[1920,1080], 'fps':30, 'simulation_only':True,
                              'narration_gain':'two-pass final-mix loudness normalization',
                              'music_gain':0.4, 'music_ducking':'sidechain, threshold 0.08, ratio 3, attack 20ms, release 500ms',
                              'score_preparation':json.loads((OUT/'score-preparation.json').read_text()) if not draft else None,
                              'status':'draft without authorized score' if draft else 'local master'})
    path=OUT/'bounder.otio'
    otio.adapters.write_to_file(timeline,str(path))
    return path

def execute_timeline(path, draft, reuse_picture=False):
    from captions import verify, parse_srt, sha256
    verify()
    caption_receipt=json.loads((OUT/'caption-receipt.json').read_text())
    timeline=otio.adapters.read_from_file(str(path))
    assert len(timeline.tracks)==(2 if draft else 3), 'Draft/score track mismatch'
    video=timeline.tracks[0]
    assert round(video.duration().to_seconds()*FPS)==3600
    paths=[]
    for index,clip in enumerate(video):
        source=pathlib.Path(clip.media_reference.target_url)
        start=round(clip.source_range.start_time.to_seconds()*FPS)
        count=round(clip.source_range.duration.to_seconds()*FPS)
        probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=nb_frames,r_frame_rate','-of','json',str(source)]))['streams'][0]
        if start==0 and int(probe['nb_frames'])==count and probe['r_frame_rate']=='30/1':
            paths.append(source)
        else:
            trimmed=OUT/'scenes'/f'otio-trim-{index}.mp4'
            run(['-v','error','-i',str(source),'-vf',f'trim=start_frame={start}:end_frame={start+count},setpts=PTS-STARTPTS',
                 '-an','-frames:v',str(count),'-r','30','-c:v','libx264','-preset','fast','-crf','18',str(trimmed)])
            paths.append(trimmed)
    concat=OUT/'timeline-concat.txt'
    concat.write_text(''.join("file '"+str(p).replace("'", "'\\''")+"'\n" for p in paths))
    voice_track=timeline.tracks[1]
    offset=voice_track[0].duration().to_seconds()
    voice=voice_track[1].media_reference.target_url
    voice_start=voice_track[1].source_range.start_time.to_seconds()
    voice_duration=voice_track[1].source_range.duration.to_seconds()
    assert voice_start==0 and offset==caption_receipt['placement']['narration_offset_seconds']
    assert sha256(pathlib.Path(voice))==caption_receipt['inputs']['narration']['sha256']
    assert abs(voice_duration-caption_receipt['placement']['measured_narration_duration_seconds'])<1e-6
    inputs=['-f','concat','-safe','0','-i',str(concat),'-i',voice]
    base=f'[1:a]atrim=start={voice_start}:duration={voice_duration},asetpts=PTS-STARTPTS,aresample=48000,pan=stereo|c0=c0|c1=c0,adelay={round(offset*1000)}:all=1,apad,atrim=duration=120[voice];'
    if len(timeline.tracks)>2:
        inputs+=['-i',timeline.tracks[2][0].media_reference.target_url]
        base+='[voice]asplit=2[main][side];[2:a]aresample=48000,volume=0.4,afade=t=in:st=0:d=0.7,afade=t=out:st=117:d=3,apad,atrim=duration=120[bed];[bed][side]sidechaincompress=threshold=0.08:ratio=3:attack=20:release=500[ducked];[main][ducked]amix=inputs=2:normalize=0[mix];'
    else:
        base+='[voice]anull[mix];'
    measured=run(['-v','info',*inputs,'-filter_complex',base+'[mix]loudnorm=I=-16:TP=-2.3:LRA=11:print_format=json[out]', '-map','[out]','-f','null','-'],capture_output=True,text=True)
    log=measured.stderr
    stats=json.loads(log[log.rfind('{'):log.rfind('}')+1])
    (OUT/'loudness-first-pass.json').write_text(json.dumps(stats,indent=2))
    norm=f"loudnorm=I=-16:TP=-2.3:LRA=11:measured_I={stats['input_i']}:measured_TP={stats['input_tp']}:measured_LRA={stats['input_lra']}:measured_thresh={stats['input_thresh']}:offset={stats['target_offset']}:linear=true:print_format=json"
    final=OUT/('bounder-draft.mp4' if draft else 'bounder-final.mp4')
    encoded=run(['-v','info',*inputs,'-filter_complex',base+'[mix]'+norm+'[out]', '-map','0:v:0','-map','[out]',
                '-c:v','copy','-c:a','aac','-b:a','192k','-ar','48000','-t','120','-movflags','+faststart',str(final)],capture_output=True,text=True)
    (OUT/'final-mix-encode.log').write_text(encoded.stderr)
    captioned=final.with_name(final.stem+'-captioned.mp4')
    from burn_captions import burn
    if reuse_picture:
        assert captioned.exists(), 'No previously bound caption picture to reuse'
        temporary=captioned.with_suffix('.next.mp4')
        run(['-v','error','-i',str(captioned),'-i',str(final),'-map','0:v:0','-map','1:a:0',
             '-c','copy','-movflags','+faststart',str(temporary)])
        temporary.replace(captioned)
    else:
        burn(final,captioned)
    probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=nb_frames,r_frame_rate,width,height:format=duration','-of','json',str(final)]))
    picture=probe['streams'][0]
    assert int(picture['nb_frames'])==3600 and picture['r_frame_rate']=='30/1'
    assert picture['width']==1920 and picture['height']==1080 and abs(float(probe['format']['duration'])-120)<0.025
    receipt=json.loads((OUT/'caption-receipt.json').read_text())
    receipt['final_video']={'path':str(final.relative_to(ROOT.parents[1])), 'sha256':hash_file(final), 'status':'bound to exact export'}
    receipt['captioned_video']={'path':str(captioned.relative_to(ROOT.parents[1])), 'sha256':hash_file(captioned)}
    (OUT/'caption-receipt.json').write_text(json.dumps(receipt,indent=2))
    (OUT/'assembly-receipt.json').write_text(json.dumps({'otio_sha256':hash_file(path),'master_sha256':hash_file(final),
        'captioned_sha256':hash_file(captioned),'timeline_frames':3600,'narration_offset':offset,'score_present':len(timeline.tracks)>2},indent=2))
    print(final,flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--draft-without-music',action='store_true');p.add_argument('--reuse-scenes',action='store_true');p.add_argument('--reuse-caption-picture',action='store_true');args=p.parse_args()
    if not args.draft_without_music and not (OUT/'score.wav').exists():
        raise RuntimeError('Prepared score missing; generate authorized music and prepare score.wav first.')
    path=make_timeline(args.draft_without_music,args.reuse_scenes)
    if args.reuse_caption_picture and not args.reuse_scenes:
        raise RuntimeError("Caption picture reuse requires matching cached-scene hashes")
    execute_timeline(path,args.draft_without_music,args.reuse_caption_picture)
