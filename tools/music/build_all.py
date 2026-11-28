"""Gera todo o conteúdo musical do Pulso em public/songs/:

- audio.mp3 (MP3 192 kbps, 44,1 kHz, estéreo) de cada faixa original
- normal.json / hard.json / extreme.json (charts no formato do motor)
- cover.webp (arte gerada por código)
- catalog.json (metadados, licença, créditos e informações de áudio)

Uso: python -I tools/music/build_all.py [id_da_musica ...]
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from charts import generate, summarize  # noqa: E402
from covers import SYMBOLS, cover  # noqa: E402
from render import OFFSET, render_song  # noqa: E402
from songs import SONGS  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'public', 'songs')
DEBUG = os.path.join(HERE, 'out')


def write_wav(path: str, stereo: np.ndarray) -> None:
    pcm = (np.clip(stereo.T, -1, 1) * 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(44100)
        w.writeframes(pcm.tobytes())


def main(only: list[str]) -> None:
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(DEBUG, exist_ok=True)
    catalog = []
    for song in SONGS:
        if only and song.id not in only:
            prev = os.path.join(OUT, song.id, 'meta.json')
            if os.path.exists(prev):
                catalog.append(json.load(open(prev, encoding='utf-8')))
            continue
        print(f'== {song.title} ({song.bpm} BPM)')
        r = render_song(song)
        d = os.path.join(OUT, song.id)
        os.makedirs(d, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            wav = os.path.join(tmp, 'mix.wav')
            write_wav(wav, r.audio)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '192k',
                            '-ar', '44100', os.path.join(d, 'audio.mp3')], check=True)
        json.dump({'events': r.events, 'sections': r.sections}, open(os.path.join(DEBUG, f'{song.id}.events.json'), 'w'))
        spb = 60 / song.bpm
        charts_meta = {}
        for diff in ('normal', 'hard', 'extreme'):
            ch = generate(song, r, diff)
            json.dump(ch, open(os.path.join(d, f'{diff}.json'), 'w', encoding='utf-8'), separators=(',', ':'))
            print('  ' + summarize(ch, spb))
            charts_meta[diff] = {'file': f'{diff}.json', 'notes': len(ch['notes']), 'version': ch['version']}
        cover(song.theme, SYMBOLS.get(song.theme['name'], 'pulse')).save(os.path.join(d, 'cover.webp'), quality=88)
        size = os.path.getsize(os.path.join(d, 'audio.mp3'))
        meta = {
            'id': song.id,
            'title': song.title,
            'artist': song.artist,
            'genre': song.genre,
            'bpm': song.bpm,
            'duration': round(r.duration, 3),
            'offset': OFFSET,
            'firstSound': OFFSET,
            'description': song.description,
            'theme': song.theme,
            'unlockStars': song.unlock_stars,
            'tutorial': song.tutorial,
            'cover': 'cover.webp',
            'audio': {'file': 'audio.mp3', 'codec': 'mp3', 'bitrateKbps': 192, 'sampleRate': 44100,
                      'channels': 2, 'bytes': size},
            'charts': charts_meta,
            'license': {
                'status': 'autorizado',
                'type': 'Composição original do projeto Pulso',
                'notes': 'Música, arranjo e síntese gerados pelo código em tools/music. Sem samples de terceiros.',
            },
            'credits': 'Composição e produção: Pulso Original (tools/music)',
        }
        json.dump(meta, open(os.path.join(d, 'meta.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        catalog.append(meta)
        print(f'  áudio {r.duration:.1f}s, {size / 1e6:.2f} MB')
    order = {s.id: i for i, s in enumerate(SONGS)}
    catalog.sort(key=lambda m: order.get(m['id'], 99))
    json.dump({'version': 1, 'songs': catalog}, open(os.path.join(OUT, 'catalog.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    print('catálogo:', [m['id'] for m in catalog])


if __name__ == '__main__':
    main(sys.argv[1:])
