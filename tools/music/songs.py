"""Composições originais do Pulso: estrutura, harmonia, melodias e padrões rítmicos.

Cada música é descrita como dados (seções, acordes, padrões e motivos melódicos). O renderizador
(render.py) transforma isso em áudio e numa lista de eventos musicais usados para gerar os charts.
Todo o material é original e pertence ao projeto.
"""
from __future__ import annotations

from dataclasses import dataclass, field

MINOR = [0, 2, 3, 5, 7, 8, 10]
MAJOR = [0, 2, 4, 5, 7, 9, 11]
DORIAN = [0, 2, 3, 5, 7, 9, 10]

# Motivo melódico: lista de (batida dentro de 2 compassos, duração em batidas, grau relativo à
# fundamental do acorde do compasso em que a nota cai). Graus 0/2/4/7 = notas do acorde.
Motif = list[tuple[float, float, int]]


@dataclass
class Section:
    name: str
    bars: int
    chords: list[int]
    drums: str
    bass: str | None = None
    layers: tuple[str, ...] = ()
    motif: str | None = None
    energy: float = 0.5
    fx_in: tuple[str, ...] = ()
    fx_out: tuple[str, ...] = ()
    # Esta seção começa com uma nota de fase (a anterior termina com respiro).
    stage: bool = False
    # Rótulo de chart: de onde tirar as notas ('lead', 'drums', 'arp', 'pad', 'mix').
    chart: str = 'mix'


@dataclass
class Song:
    id: str
    title: str
    artist: str
    genre: str
    bpm: float
    root: int  # MIDI da tônica (oitava 3/4)
    scale: list[int]
    sections: list[Section]
    motifs: dict[str, Motif]
    lead_style: str = 'square'
    bass_style: str = 'pluck'
    seed: int = 1
    theme: dict = field(default_factory=dict)
    description: str = ''
    unlock_stars: int = 0
    tutorial: bool = False


# ----------------------------------------------------------------------------- motivos

NEON_MOTIFS: dict[str, Motif] = {
    # gancho do drop: síncopes de house
    'hook': [
        (0.0, 0.5, 4), (0.75, 0.25, 2), (1.5, 0.5, 4), (2.0, 0.5, 7), (2.75, 1.0, 6),
        (4.0, 0.5, 4), (4.5, 0.5, 2), (5.5, 1.0, 0), (7.0, 0.5, 1), (7.5, 0.5, 2),
    ],
    'hook_b': [
        (0.0, 0.5, 7), (0.5, 0.5, 6), (1.0, 0.5, 4), (1.75, 0.75, 2), (3.0, 0.5, 4),
        (4.0, 1.5, 2), (6.0, 0.5, 0), (6.5, 0.5, 1), (7.0, 1.0, 2),
    ],
    'verse': [
        (0.0, 1.0, 2), (1.5, 0.5, 4), (2.0, 1.5, 2), (4.0, 0.5, 0), (4.5, 0.5, 2),
        (5.0, 2.5, 4),
    ],
    'break': [
        (0.0, 3.0, 4), (4.0, 3.5, 2),
    ],
}

MARE_MOTIFS: dict[str, Motif] = {
    'hook': [
        (0.0, 1.0, 4), (1.0, 0.5, 2), (1.5, 1.5, 4), (3.0, 1.0, 7),
        (4.0, 1.5, 6), (5.5, 0.5, 4), (6.0, 2.0, 2),
    ],
    'hook_b': [
        (0.0, 0.5, 2), (0.5, 0.5, 4), (1.0, 1.0, 7), (2.0, 1.0, 9), (3.0, 1.0, 7),
        (4.0, 3.0, 4), (7.0, 0.5, 2), (7.5, 0.5, 4),
    ],
    'verse': [
        (0.0, 1.5, 0), (1.5, 0.5, 2), (2.0, 2.0, 4), (4.0, 1.0, 2), (5.0, 3.0, 0),
    ],
    'break': [
        (0.0, 4.0, 4), (4.0, 4.0, 7),
    ],
}

BRASA_MOTIFS: dict[str, Motif] = {
    'hook': [
        (0.0, 0.25, 7), (0.5, 0.25, 7), (1.0, 0.5, 6), (1.5, 0.5, 4), (2.5, 0.5, 2),
        (3.0, 1.0, 4), (4.0, 0.25, 7), (4.5, 0.25, 7), (5.0, 0.5, 9), (5.75, 0.75, 7),
        (6.5, 1.5, 4),
    ],
    'hook_b': [
        (0.0, 0.75, 4), (0.75, 0.75, 6), (1.5, 1.0, 7), (3.0, 0.5, 6), (3.5, 0.5, 4),
        (4.0, 0.75, 2), (4.75, 0.75, 4), (5.5, 2.5, 0),
    ],
    'verse': [
        (0.0, 0.5, 0), (1.0, 0.5, 2), (2.0, 1.0, 4), (3.5, 0.5, 2), (4.0, 2.0, 0), (6.0, 1.0, 2),
    ],
    'break': [
        (0.0, 2.0, 4), (2.0, 2.0, 2), (4.0, 4.0, 0),
    ],
}

PRIMEIRO_MOTIFS: dict[str, Motif] = {
    'hook': [
        (0.0, 1.0, 4), (1.0, 1.0, 2), (2.0, 2.0, 4), (4.0, 1.0, 2), (5.0, 1.0, 0), (6.0, 2.0, 2),
    ],
    'hook_b': [
        (0.0, 1.0, 0), (1.0, 1.0, 2), (2.0, 1.0, 4), (3.0, 1.0, 7), (4.0, 4.0, 4),
    ],
    'verse': [
        (0.0, 2.0, 0), (2.0, 2.0, 2), (4.0, 4.0, 4),
    ],
    'break': [
        (0.0, 4.0, 2), (4.0, 4.0, 4),
    ],
}


# ----------------------------------------------------------------------------- músicas

SONGS: list[Song] = [
    Song(
        id='primeiro-pulso',
        title='Primeiro Pulso',
        artist='Pulso Original',
        genre='Pop eletrônico',
        bpm=96,
        root=60,  # Dó maior
        scale=MAJOR,
        lead_style='soft',
        bass_style='pluck',
        seed=11,
        tutorial=True,
        unlock_stars=0,
        description='Faixa de aprendizado: toques, holds e swipes, um de cada vez.',
        theme={'name': 'aurora', 'bg': '#0b1a33', 'bg2': '#1f5f9e', 'accent': '#38bdf8', 'hit': '#22d3ee',
               'bar': '#e0f2fe', 'glow': '#7dd3fc'},
        motifs=PRIMEIRO_MOTIFS,
        sections=[
            Section('intro', 4, [0, 5, 3, 4], 'four', None, ('pad',), None, 0.25, ('crash',), (), False, 'drums'),
            Section('verse', 4, [0, 5, 3, 4], 'pop', 'pop', ('pad', 'lead'), 'verse', 0.4, ('crash',), (), True, 'lead'),
            Section('chorus', 4, [3, 4, 0, 5], 'pop', 'pop', ('pad', 'lead', 'pluck'), 'hook', 0.55, ('crash', 'impact'), ('roll',), True, 'lead'),
            Section('break', 4, [5, 3, 0, 4], 'break_lite', 'sub_long', ('pad', 'bell'), 'break', 0.3, ('downlift',), ('riser',), True, 'pad'),
            Section('chorus2', 4, [3, 4, 0, 5], 'pop', 'pop', ('pad', 'lead', 'pluck'), 'hook_b', 0.6, ('crash', 'impact'), (), True, 'lead'),
            Section('outro', 2, [0, 0], 'four', None, ('pad',), None, 0.2, ('crash',), (), False, 'drums'),
        ],
    ),
    Song(
        id='neon-carioca',
        title='Neon Carioca',
        artist='Pulso Original',
        genre='House',
        bpm=124,
        root=53,  # Fá menor
        scale=MINOR,
        lead_style='square',
        bass_style='pluck',
        seed=23,
        unlock_stars=0,
        description='House noturno com stabs de órgão e um gancho sincopado.',
        theme={'name': 'neon', 'bg': '#1a0b2e', 'bg2': '#6b21a8', 'accent': '#e879f9', 'hit': '#f0abfc',
               'bar': '#f5d0fe', 'glow': '#d946ef'},
        motifs=NEON_MOTIFS,
        sections=[
            Section('intro', 8, [0, 5, 2, 6], 'house_lite', None, ('pad',), None, 0.3, ('crash',), (), False, 'drums'),
            Section('verse', 8, [0, 5, 2, 6], 'house', 'offbeat', ('stab', 'lead'), 'verse', 0.5, ('crash',), ('roll',), True, 'lead'),
            Section('drop', 16, [0, 5, 2, 6], 'house', 'offbeat', ('stab', 'lead', 'pad'), 'hook', 0.85, ('crash', 'impact'), (), True, 'lead'),
            Section('break', 8, [5, 2, 6, 0], 'break_lite', 'sub_long', ('pad', 'arp'), 'break', 0.4, ('downlift',), ('riser', 'roll'), True, 'arp'),
            Section('drop2', 16, [0, 5, 2, 6], 'house', 'offbeat', ('stab', 'lead', 'pad', 'arp'), 'hook_b', 1.0, ('crash', 'impact'), (), True, 'lead'),
            Section('outro', 4, [0, 0, 5, 0], 'house_lite', None, ('pad',), None, 0.3, ('crash',), (), False, 'drums'),
        ],
    ),
    Song(
        id='mare-alta',
        title='Maré Alta',
        artist='Pulso Original',
        genre='Synthwave',
        bpm=108,
        root=57,  # Lá menor
        scale=MINOR,
        lead_style='saw',
        bass_style='pluck',
        seed=37,
        unlock_stars=3,
        description='Synthwave de beira-mar: baixo pulsante e lead brilhante.',
        theme={'name': 'mare', 'bg': '#06221f', 'bg2': '#0f766e', 'accent': '#2dd4bf', 'hit': '#34d399',
               'bar': '#ccfbf1', 'glow': '#5eead4'},
        motifs=MARE_MOTIFS,
        sections=[
            Section('intro', 4, [0, 5, 3, 6], 'synth_lite', 'eighths', ('pad',), None, 0.3, ('crash',), (), False, 'drums'),
            Section('verse', 8, [0, 5, 3, 6], 'synth', 'eighths', ('pad', 'lead'), 'verse', 0.5, ('crash',), ('roll',), True, 'lead'),
            Section('drop', 8, [5, 6, 0, 4], 'synth', 'eighths', ('pad', 'lead', 'arp'), 'hook', 0.8, ('crash', 'impact'), (), True, 'lead'),
            Section('break', 8, [3, 4, 0, 5], 'break_lite', 'sub_long', ('pad', 'bell'), 'break', 0.4, ('downlift',), ('riser', 'roll'), True, 'pad'),
            Section('drop2', 12, [5, 6, 0, 4], 'synth', 'eighths', ('pad', 'lead', 'arp'), 'hook_b', 1.0, ('crash', 'impact'), (), True, 'lead'),
            Section('outro', 4, [0, 5, 0, 0], 'synth_lite', 'sub_long', ('pad',), None, 0.3, ('crash',), (), False, 'drums'),
        ],
    ),
    Song(
        id='brasa',
        title='Brasa',
        artist='Pulso Original',
        genre='Drum & bass',
        bpm=140,
        root=50,  # Ré dórico
        scale=DORIAN,
        lead_style='square',
        bass_style='reese',
        seed=51,
        unlock_stars=8,
        description='Drum & bass quente, com quebras rápidas e baixo grave.',
        theme={'name': 'brasa', 'bg': '#2a0f05', 'bg2': '#c2410c', 'accent': '#fb923c', 'hit': '#f472b6',
               'bar': '#fed7aa', 'glow': '#fdba74'},
        motifs=BRASA_MOTIFS,
        sections=[
            Section('intro', 8, [0, 3, 0, 4], 'dnb_lite', None, ('pad',), None, 0.35, ('crash',), (), False, 'drums'),
            Section('verse', 8, [0, 3, 0, 4], 'dnb', 'sub_long', ('pad', 'lead'), 'verse', 0.55, ('crash',), ('roll',), True, 'lead'),
            Section('drop', 16, [0, 3, 6, 4], 'dnb', 'reese', ('lead', 'stab'), 'hook', 0.9, ('crash', 'impact'), (), True, 'lead'),
            Section('break', 8, [3, 4, 0, 6], 'break_lite', 'sub_long', ('pad', 'arp'), 'break', 0.45, ('downlift',), ('riser', 'roll'), True, 'arp'),
            Section('drop2', 16, [0, 3, 6, 4], 'dnb', 'reese', ('lead', 'stab', 'arp'), 'hook_b', 1.0, ('crash', 'impact'), (), True, 'lead'),
            Section('outro', 4, [0, 0, 3, 0], 'dnb_lite', None, ('pad',), None, 0.3, ('crash',), (), False, 'drums'),
        ],
    ),
]


def degree_to_midi(song: Song, degree: int, octave: int = 0) -> int:
    s = song.scale
    o, d = divmod(degree, len(s))
    return song.root + 12 * (o + octave) + s[d]


def chord_midis(song: Song, root_degree: int, octave: int = 0, seventh: bool = False) -> list[int]:
    degs = [root_degree, root_degree + 2, root_degree + 4] + ([root_degree + 6] if seventh else [])
    return [degree_to_midi(song, d, octave) for d in degs]
