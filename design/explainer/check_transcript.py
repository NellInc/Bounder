"""Compare final actual-audio ASR with approved words, retaining recognized deltas."""
import difflib
import hashlib
import json
import pathlib
import re
import sys

ROOT=pathlib.Path(__file__).resolve().parent
response=pathlib.Path(sys.argv[1])
script=json.loads((ROOT/'script.json').read_text())
asr=json.loads(response.read_text())
expected=' '.join(s['narration'] for s in script['scenes'])
def normalize(text):
    text=text.lower().replace('organizational','organisational').replace('spacefleet','space fleet')
    return re.findall(r"[a-z]+(?:'[a-z]+)?",text)
a,b=normalize(expected),normalize(asr['text'])
deltas=[{'type':op,'expected':a[i:j],'recognized':b[k:l]} for op,i,j,k,l in difflib.SequenceMatcher(a=a,b=b).get_opcodes() if op!='equal']
result={'approved_script_sha256':hashlib.sha256((ROOT/'script.json').read_bytes()).hexdigest(),
        'actual_audio_sha256':hashlib.sha256((ROOT/'output/review-audio.wav').read_bytes()).hexdigest(),
        'asr_response':str(response.resolve()),'asr_sha256':hashlib.sha256(response.read_bytes()).hexdigest(),
        'lexical_normalizations':['US/British organisational spelling','fused Spacefleet proper-name spacing'],
        'script_tokens':len(a),'recognized_tokens':len(b),'differences':deltas,'verdict':'PASS' if not deltas else 'REVIEW REQUIRED'}
(ROOT/'output/final-transcript-check.json').write_text(json.dumps(result,indent=2))
print(json.dumps(result,indent=2))
if deltas:raise SystemExit(1)
