"""Records the clips of the app's own voice (assets/say/), once per new route, terminal or wording.

  node tools/voice/phrases.mjs <septa-gtfs/data> > list.json
  python3 tools/voice/record.py list.json <work folder> <kokoro-multi-lang-v1_0 folder> <vosk model folder>

Needs: pip install sherpa-onnx numpy vosk; ffmpeg. Kokoro: github.com/k2-fsa/sherpa-onnx, release
tts-models (Apache 2.0). Voice: af_heart (deen's pick, Jan 1 2027). Recordings are kept in the work
folder by their text, so a second run only records what is new. names.txt: local names the voice says
wrong, and a spelling that makes it say them right; change a line there and run this again. A full run takes about 20 minutes.
With "add" at the end only the new texts are recorded and put behind the clips there are (a minute); then the work
folder can be empty. Our own assets/ear/model-en.bin, unpacked, does as the vosk model.
"""
import sys, json, os, re, hashlib, subprocess
from multiprocessing import Pool
import numpy as np

SPEAKER, RATE = 3, 24000
W = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
X = " ten twenty thirty forty fifty sixty seventy eighty ninety".split(' ')
two = lambda n: W[n] if n < 20 else X[n // 10] + ('-' + W[n % 10] if n % 10 else '')


def numbers():
    L = {}
    for h in range(1, 13):
        for m in range(60):
            for a in 'AP':
                L[f'{h}:{m:02d} {a.lower()}m'] = two(h) + (' ' if m == 0 else ' oh ' + W[m] + ' ' if m < 10 else ' ' + two(m) + ' ') + ('AM.' if a == 'A' else 'P M.')        # "A M" came out too weak to tell from PM
    for n in range(1, 1000):
        r = n % 100
        L[f'n{n}'] = (two(n) if n < 100 else W[n // 100] + (' hundred' if r == 0 else ' oh ' + W[r] if r < 10 else ' ' + two(r))) + '.'
    for n in range(10): L[f's{n:02d}'] = 'hundred.' if n == 0 else 'oh ' + W[n] + '.'
    for n in range(1, 10): L[f'n{n}000'] = W[n] + ' thousand.'
    return L


NAMES = dict(l.strip().split(' ', 1) for l in open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'names.txt')) if l.strip())
spell = lambda say: re.sub('[A-Za-z]+', lambda m: NAMES.get(m[0].lower(), m[0]), say.replace('’', "'"))          # the voice leaves out "don’t" with a curly one
full = lambda say: spell(say[:-2] + ' eight.' if say.endswith(' |') else say)
raw = lambda text: f'{WORK}/{hashlib.sha1(text.encode()).hexdigest()[:16]}.npy'


def start(work, kokoro, vosk):
    global WORK, K, V, tts, model
    WORK, K, V, tts, model = work, kokoro.rstrip('/') + '/', vosk, None, None


def record(text):
    global tts
    if os.path.exists(raw(text)): return
    import sherpa_onnx as S
    if not tts:
        tts = S.OfflineTts(S.OfflineTtsConfig(model=S.OfflineTtsModelConfig(num_threads=1, kokoro=S.OfflineTtsKokoroModelConfig(
            model=K + 'model.onnx', voices=K + 'voices.bin', tokens=K + 'tokens.txt', data_dir=K + 'espeak-ng-data', dict_dir=K + 'dict', lexicon=K + 'lexicon-us-en.txt'))))
    x = np.array(tts.generate(text, sid=SPEAKER, speed=1.0).samples, np.float32)
    np.save(raw(text), (x * 32000).clip(-32767, 32767).astype('<i2'))


def words(x, text):
    """Where each word of the text is: [{ word, start, end }] in seconds."""
    global model
    from vosk import Model, KaldiRecognizer, SetLogLevel
    SetLogLevel(-1)
    model = model or Model(V)
    y = np.interp(np.arange(0, len(x), 1.5), np.arange(len(x)), x).astype('<i2')
    k = KaldiRecognizer(model, 16000, json.dumps([re.sub("[^a-z' ]", '', text.lower().replace('’', "'")), '[unk]'])); k.SetWords(True); k.AcceptWaveform(y.tobytes() + bytes(16000))
    return json.loads(k.FinalResult()).get('result', [])


def clip(a):
    """-> key, mp3, note."""
    key, say = a
    x = np.load(raw(full(say))).astype(np.float32); note = ''
    if say.endswith(' |'):
        w = words(x, full(say))
        if not w or w[-1]['word'] not in ('eight', 'ate', 'a', 'hate'): note = 'CUT? ' + ' '.join(q['word'] for q in w)
        # The quietest spot around the start of "eight".
        at = int((w[-1]['start'] if w else len(x) / RATE * .6) * RATE); lo, hi = max(0, at - int(.09 * RATE)), at + int(.05 * RATE); n = 240
        e = [np.abs(x[i:i + n]).mean() for i in range(lo, hi, n // 2)]
        x = x[:lo + int(np.argmin(e)) * (n // 2) + n // 2]
    on = np.where(np.abs(x) > 300)[0]
    x = x[max(0, on[0] - 480):on[-1] + 960]
    loud = np.abs(x) > 1000
    x = x * min(3600 / np.sqrt((x[loud] ** 2).mean()), 30000 / np.abs(x).max())       # all equally loud
    f = np.linspace(0, 1, 120); x[:120] *= f; x[-120:] *= f[::-1]
    mp3 = subprocess.run(['ffmpeg', '-v', 'error', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '40k', '-reservoir', '0', '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', '-'],
                         input=x.astype('<i2').tobytes(), capture_output=True, check=True).stdout
    return key, mp3, note


if __name__ == '__main__':
    lst, work = sys.argv[1], sys.argv[2]; os.makedirs(work, exist_ok=True)
    L = {**numbers(), **json.load(open(lst))}
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../assets/say/'); os.makedirs(out, exist_ok=True)
    have = []
    if sys.argv[5:] == ['add']:
        old = json.load(open(out + 'clips.json')); was = open(out + old['file'], 'rb').read(); at = 0
        for k, n in old['clips']:
            have.append((k, was[at:at + n], '')); at += n
        L = {k: v for k, v in L.items() if k not in dict(old['clips'])}
    with Pool(os.cpu_count(), start, sys.argv[2:5]) as p:
        list(p.imap_unordered(record, sorted({full(s) for s in L.values()}), 8))
        C = have + p.map(clip, sorted(L.items()), 16)
    for k, _, note in C:
        if note: print(k, '|', note)
    data = b''.join(c[1] for c in C); name = 'clips-' + hashlib.sha1(data).hexdigest()[:10] + '.bin'
    for f in os.listdir(out):
        if f.startswith('clips-'): os.remove(out + f)
    open(out + name, 'wb').write(data)
    json.dump({'file': name, 'clips': [[c[0], len(c[1])] for c in C]}, open(out + 'clips.json', 'w'), separators=(',', ':'), ensure_ascii=False)
    print(len(C), 'clips,', round(len(data) / 1e6, 1), 'MB')
