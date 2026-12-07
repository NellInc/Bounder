"""One authorized ElevenLabs instrumental score, credentials only from Keychain."""
import hashlib
import json
import pathlib
import subprocess
import time

import requests

ROOT=pathlib.Path(__file__).resolve().parent
OUT=ROOT/'output';RECEIPTS=ROOT/'receipts'
authority=RECEIPTS/'music-authorization.json'
if not authority.exists():
    raise RuntimeError('Pending Nell: authorization for the project-labelled ElevenLabs account.')
approval=json.loads(authority.read_text())
if approval.get('approved') is not True or approval.get('ceiling_usd') != 5:
    raise RuntimeError('Missing explicit account authorization and $5 spending ceiling.')
record=RECEIPTS/'music-generation.json'
if record.exists():
    raise RuntimeError('Music already has a reservation; reconcile its outcome, never blindly repeat.')
key=subprocess.run(['security','find-generic-password','-s',approval['service'],'-a',approval['account'],'-w'],capture_output=True,text=True,check=True).stdout.strip()
client=requests.Session();client.headers['xi-api-key']=key
body={'model_id':'music_v2_5','music_length_ms':120000,'force_instrumental':True,
      'prompt':'A beautifully restrained instrumental score for a two-minute university-level architectural explainer about local authority and accountability. Contemporary chamber-electronic, warm felt piano, very sparse low-register marimba, soft sustained string harmonics and quiet analogue texture. Understated intellectual curiosity, serene confidence, a little human warmth. Slow continuous development, gentle spacious pulse, no dramatic riser, no impact, no strong drums, no bright busy melody, no aggressive bass. Remain beneath spoken narration. Slight broadening around the final twenty seconds, an elegant resolved ending fading into silence at two minutes. Instrumental only, no singing, speech or vocal-like chops.'}
receipt={'provider':'ElevenLabs','model':body['model_id'],'reserved_usd':5,'estimated_list_price_usd':0.30,
         'cost_usd':None,'status':'reserved','authorization':approval,'created_utc':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'request_sha256':hashlib.sha256(json.dumps(body,sort_keys=True).encode()).hexdigest()}
def save():record.write_text(json.dumps(receipt,indent=2))
save()
try:
    response=client.post('https://api.elevenlabs.io/v1/music',params={'output_format':'mp3_48000_192'},json=body,timeout=(30,360))
except requests.RequestException:
    receipt['status']='submission_uncertain';save();raise
receipt['http_status']=response.status_code
receipt['request_id']=response.headers.get('request-id')
receipt['song_id']=response.headers.get('song-id')
receipt['character_cost']=response.headers.get('x-character-cost')
if not response.ok:
    receipt['status']='rejected';receipt['provider_error']=response.json();save();raise RuntimeError('Music request rejected; see retained receipt.')
if 'audio' not in response.headers.get('content-type',''):
    receipt['status']='unexpected_content';save();raise RuntimeError('Music returned non-audio content.')
media=OUT/'music.mp3';media.write_bytes(response.content)
receipt.update(status='completed',output_sha256=hashlib.sha256(response.content).hexdigest(),bytes=len(response.content))
save();print('Instrumental score completed; monetary billing retained as unknown until provider reconciliation.')
