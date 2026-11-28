"""Gera charts (Normal, Difícil, Extremo) a partir dos eventos musicais reais de cada faixa.

As notas seguem o que toca: melodia, bateria, arpejos e acordes longos. Regras de jogabilidade
(espaçamento, duas mãos, holds e swipes) dependem da dificuldade. A saída é validada antes de gravar.
"""
from __future__ import annotations

import random

CARD = ['up', 'down', 'left', 'right']
DIAG = ['upLeft', 'upRight', 'downLeft', 'downRight']

PARAMS = {
    'normal': dict(min_gap=1.0, min_gap_s=0.40, lane_gap=1.0, grid=0.5, hold_min=1.5, hold_rate=0.8, swipe_rate=0.10,
                   extra=set(),
                   dirs=['up', 'down'], double_rate=0.0, switch_rate=0.0, flick_end_rate=0.0, arp=False,
                   stage_clear=1.5, low_energy_mult=1.6),
    'hard': dict(min_gap=0.5, min_gap_s=0.19, lane_gap=0.5, grid=0.5, hold_min=1.5, hold_rate=0.6, swipe_rate=0.14,
                 extra={'bass', 'arp'},
                 dirs=CARD, double_rate=0.10, switch_rate=0.15, flick_end_rate=0.25, arp=True,
                 stage_clear=1.0, low_energy_mult=1.5),
    'extreme': dict(min_gap=0.25, min_gap_s=0.115, lane_gap=0.25, grid=0.25, hold_min=1.0, hold_rate=0.55, swipe_rate=0.17,
                    extra={'bass', 'arp', 'ohat', 'rim', 'stab'},
                    dirs=CARD + DIAG, double_rate=0.2, switch_rate=0.4, flick_end_rate=0.4, arp=True,
                    stage_clear=1.0, low_energy_mult=1.35),
}

PRIORITY = {'lead': 6, 'crash': 5, 'impact': 5, 'snare': 4, 'clap': 4, 'stab': 3, 'bell': 3, 'kick': 3,
            'arp': 2, 'bass': 1, 'pad': 2, 'ohat': 1, 'rim': 2}

# Tutorial (Normal da faixa de aprendizado): tipos liberados por seção.
TUTORIAL_KINDS = {'intro': {'tap'}, 'verse': {'tap'}, 'chorus': {'tap', 'hold'}, 'break': {'swipe', 'tap'},
                  'chorus2': {'tap', 'hold', 'swipe'}, 'outro': {'tap'}}


def _sources_for(section: dict, extra: set[str] = frozenset()) -> set[str]:
    src = section['chart']
    if section['energy'] >= 0.5:
        return _base_sources(src) | set(extra)
    return _base_sources(src)


def _base_sources(src: str) -> set[str]:
    if src == 'drums':
        return {'kick', 'snare', 'clap', 'crash', 'rim'}
    if src == 'lead':
        return {'lead', 'kick', 'snare', 'clap', 'crash', 'stab'}
    if src == 'arp':
        return {'arp', 'pad', 'crash', 'rim', 'bell'}
    if src == 'pad':
        return {'pad', 'bell', 'crash', 'rim'}
    return set(PRIORITY)


def generate(song, render, difficulty: str) -> dict:
    P = PARAMS[difficulty]
    rnd = random.Random(f'{song.id}-{difficulty}')
    spb = 60.0 / song.bpm
    sections = render.sections
    tutorial = song.tutorial and difficulty == 'normal'

    # --- notas de fase: início de cada seção marcada + golpe final
    stage_beats: list[float] = [s['startBeat'] for s in sections if s['stage']]
    stage_beats.append(render.total_beats)
    clear = P['stage_clear']

    def near_stage(b: float) -> bool:
        return any(abs(b - sb) < clear - 1e-6 for sb in stage_beats)

    def section_of(b: float) -> dict:
        cur = sections[0]
        for s in sections:
            if s['startBeat'] <= b + 1e-6:
                cur = s
        return cur

    # --- candidatos por posição da grade
    cands: dict[float, dict] = {}
    for e in render.events:
        b = e['beat']
        sec = sections[e['section']]
        if e['role'] not in _sources_for(sec, P['extra']):
            continue
        if e['role'] == 'arp' and not P['arp']:
            continue
        grid = P['grid']
        if sec['energy'] < 0.45 and difficulty != 'extreme':
            grid = max(grid, 1.0)
        if abs(b / grid - round(b / grid)) > 1e-6:
            continue
        if b < 4 or near_stage(b) or b >= render.total_beats - 0.5:
            continue
        pr = PRIORITY.get(e['role'], 0) + (1 if abs(b - round(b)) < 1e-6 else 0)
        c = cands.get(b)
        if c is None:
            cands[b] = {'beat': b, 'prio': pr, 'role': e['role'], 'midi': e['midi'], 'dur': e['dur'],
                        'roles': {e['role']}, 'section': e['section']}
        else:
            c['roles'].add(e['role'])
            if pr > c['prio']:
                c.update(prio=pr, role=e['role'], midi=e['midi'], dur=e['dur'])

    # --- holds candidatos (decididos antes das notas curtas, para reservar o trecho)
    allow_hold_any = (not tutorial)
    for c in cands.values():
        sec = sections[c['section']]
        hold_ok = allow_hold_any or 'hold' in TUTORIAL_KINDS.get(sec['name'], set())
        dur = c['dur'] or 0.0
        if c['role'] == 'pad':
            dur = min(dur, 3.0)
        c['hold'] = None
        if hold_ok and c['role'] in ('lead', 'pad') and dur >= P['hold_min']:
            rate = 1.0 if (c['role'] == 'pad' and difficulty != 'extreme') or tutorial else P['hold_rate']
            if rnd.random() < rate:
                c['hold'] = round(c['beat'] + dur - 0.25, 4)
                c['prio'] += 2

    # --- seleção gulosa por prioridade com espaçamento
    order = sorted(cands.values(), key=lambda c: (-c['prio'], c['beat']))
    chosen: list[dict] = []
    taken: list[float] = []
    blocked: list[tuple[float, float]] = []  # trechos reservados por holds (Normal: nada dentro)

    def gap_ok(b: float, sec: dict) -> bool:
        g = P['min_gap'] * (P['low_energy_mult'] if sec['energy'] < 0.45 else 1.0)
        g = max(g, P['min_gap_s'] / spb)
        if any(lo < b < hi for lo, hi in blocked):
            return False
        return all(abs(b - t) >= g - 1e-6 for t in taken)

    for c in order:
        sec = sections[c['section']]
        # seções calmas ficam mais vazias; seções intensas aceitam tudo que couber
        if sec['energy'] < 0.45 and c['prio'] < 3:
            continue
        if not gap_ok(c['beat'], sec):
            continue
        if c['hold'] is not None:
            end = c['hold']
            if any(c['beat'] < t <= end + 0.5 for t in taken):
                if difficulty == 'normal':
                    c['hold'] = None  # não cabe: vira toque
                else:
                    pass
            if c['hold'] is not None and difficulty == 'normal':
                blocked.append((c['beat'], end + 0.75))
        chosen.append(c)
        taken.append(c['beat'])
    chosen.sort(key=lambda c: c['beat'])

    # --- tipos de nota e pistas
    notes: list[dict] = []
    lane_free = [0.0, 0.0, 0.0]  # batida a partir da qual a pista está livre
    last_lane = 1
    last_midi = None
    hold_until = -1.0  # fim do hold em andamento (qualquer pista)
    hold_lanes: set[int] = set()

    def kinds_allowed(sec_name: str) -> set[str]:
        return TUTORIAL_KINDS.get(sec_name, {'tap'}) if tutorial else {'tap', 'hold', 'swipe'}

    for i, c in enumerate(chosen):
        b = c['beat']
        sec = sections[c['section']]
        allowed = kinds_allowed(sec['name'])
        nxt_beat = chosen[i + 1]['beat'] if i + 1 < len(chosen) else render.total_beats
        prev_beat = chosen[i - 1]['beat'] if i > 0 else 0.0
        if b >= hold_until:
            hold_lanes = set()

        # pista desejada pelo contorno melódico ou pelo papel rítmico
        if c['role'] in ('lead', 'arp', 'bell', 'stab') and c['midi'] is not None and last_midi is not None:
            d = c['midi'] - last_midi
            if d >= 5:
                want = last_lane + 2 if last_lane == 0 else min(2, last_lane + 1)
            elif d > 0:
                want = last_lane + 1
            elif d <= -5:
                want = last_lane - 2 if last_lane == 2 else max(0, last_lane - 1)
            elif d < 0:
                want = last_lane - 1
            else:
                want = last_lane + (1 if last_lane < 1 else -1) if rnd.random() < 0.7 else last_lane
        elif c['role'] in ('snare', 'clap', 'rim'):
            want = 1
        elif c['role'] in ('kick', 'crash', 'impact'):
            want = 0 if last_lane >= 1 else 2
        else:
            want = rnd.choice([0, 1, 2])
        want = max(0, min(2, want))

        lane_gap = max(P['lane_gap'], P['min_gap_s'] / spb)
        candidates = sorted([0, 1, 2], key=lambda L: (abs(L - want), rnd.random()))
        lane = None
        for L in candidates:
            if L in hold_lanes:
                continue
            if lane_free[L] - 1e-6 > b - lane_gap:
                continue
            lane = L
            break
        if lane is None:
            continue

        kind = 'tap'
        note: dict = {'b': b, 'l': lane, 'k': 'tap'}
        room = nxt_beat - b
        dur = c['dur'] or 0.0
        if c['role'] == 'pad' and 'hold' in allowed:
            dur = min(dur, 3.0)
        # hold (decidido na seleção)
        if c.get('hold') is not None and 'hold' in allowed and not hold_lanes:
            end = c['hold']
            if difficulty == 'normal':
                end = min(end, nxt_beat - 0.75)
            else:
                # no Difícil/Extremo o hold pode atravessar notas de outras pistas, mas termina antes da
                # próxima nota que cair na mesma pista (ajustado depois na escolha de pista)
                end = min(end, b + 4.0)
            if end - b >= 0.75:
                kind = 'hold'
                note = {'b': b, 'l': lane, 'k': 'hold', 'e': round(end, 4)}
                if difficulty != 'normal' and end - b >= 1.5 and rnd.random() < P['switch_rate']:
                    target = 2 - lane if lane != 1 else rnd.choice([0, 2])
                    if abs(target - lane) == 2 and difficulty == 'hard':
                        target = 1
                    m0 = b + 0.5
                    m1 = min(end - 0.25, m0 + max(0.5, (end - b) * 0.4))
                    note['p'] = [[round(m0, 4), lane], [round(m1, 4), target]]
                after = [c2['beat'] for c2 in chosen if c2['beat'] > end - 0.25]
                free_after = (min(after) if after else render.total_beats) - end
                if free_after >= 0.75 and rnd.random() < P['flick_end_rate']:
                    note['d'] = rnd.choice(P['dirs'])
        # swipe
        if kind == 'tap' and 'swipe' in allowed:
            accent = ('crash' in c['roles'] or 'impact' in c['roles'])
            phrase_end = room >= 1.5 and c['role'] == 'lead'
            roll = c['role'] == 'snare' and sec['name'] not in ('intro',) and difficulty != 'normal'
            rate = P['swipe_rate'] * (2.6 if accent or phrase_end else 1.0) * (1.4 if roll else 1.0)
            if tutorial and sec['name'] == 'break':
                rate = 0.8
            if rnd.random() < rate:
                kind = 'swipe'
                note['k'] = 'swipe'
                dirs = P['dirs']
                if last_midi is not None and c['midi'] is not None:
                    up = c['midi'] >= last_midi
                    if difficulty == 'extreme' and lane != last_lane:
                        side = 'Right' if lane > last_lane else 'Left'
                        note['d'] = ('up' if up else 'down') + side
                    elif difficulty == 'hard' and lane != last_lane and rnd.random() < 0.4:
                        note['d'] = 'right' if lane > last_lane else 'left'
                    else:
                        note['d'] = 'up' if up else 'down'
                else:
                    note['d'] = rnd.choice(dirs)
                if note['d'] not in dirs:
                    note['d'] = 'up'

        notes.append(note)
        end_b = note.get('e', b)
        occupied = {lane}
        if 'p' in note:
            occupied |= {int(round(x)) for _, x in note['p']}
        for L in occupied:
            lane_free[L] = max(lane_free[L], end_b + (0.25 if kind == 'hold' else 0.0))
        if kind == 'hold':
            hold_until = end_b
            hold_lanes = set(occupied)
        last_lane = lane if 'p' not in note else int(note['p'][-1][1])
        if c['midi'] is not None:
            last_midi = c['midi']

        # nota dupla em acentos das seções intensas
        strong = abs(b - round(b)) < 1e-6 and (round(b) % 2 == 0) and len(c['roles'] & {'kick', 'crash', 'impact', 'snare', 'clap'}) >= 1
        if (P['double_rate'] > 0 and kind != 'hold' and sec['energy'] >= 0.6 and strong and not hold_lanes
                and not tutorial and rnd.random() < P['double_rate'] * (2.0 if 'crash' in c['roles'] else 1.0)):
            for L2 in sorted([0, 1, 2], key=lambda L: -abs(L - lane)):
                if L2 == lane or lane_free[L2] - 1e-6 > b - lane_gap:
                    continue
                twin = {'b': b, 'l': L2, 'k': note['k']}
                if note['k'] == 'swipe':
                    twin['d'] = note['d'] if difficulty == 'extreme' else 'up'
                    note['d'] = twin['d']
                notes.append(twin)
                lane_free[L2] = b
                break

    # --- notas de fase
    lanes_cycle = [1, 0, 2, 1, 2, 0]
    for k, sb in enumerate(stage_beats):
        lane = lanes_cycle[k % len(lanes_cycle)]
        notes.append({'b': sb, 'l': lane, 'k': 'stage'})

    notes.sort(key=lambda n: (n['b'], n['l']))
    notes = _repair(notes, spb)
    if difficulty != 'normal':
        _ensure_variety(notes, difficulty, rnd)
        notes = _repair(notes, spb)
    return {
        'format': 1,
        'song': song.id,
        'difficulty': difficulty,
        'version': '1.0.0',
        'timing': {'bpm': song.bpm, 'offset': render_offset(), 'beatsPerBar': 4},
        'duration': round(render.duration, 3),
        'notes': notes,
    }


def render_offset() -> float:
    from render import OFFSET
    return OFFSET


def _lane_busy(notes: list[dict], lane: int, lo: float, hi: float, skip: dict) -> bool:
    for o in notes:
        if o is skip:
            continue
        if lane in _occupied(o) and o['b'] < hi and _end(o) > lo - 0.25:
            return True
    return False


def _ensure_variety(notes: list[dict], difficulty: str, rnd: random.Random) -> None:
    """Garante holds curvos e holds com swipe final (mecânicas marcantes das referências)."""
    holds = [n for n in notes if n['k'] == 'hold']
    want_curve = max(1 if difficulty == 'hard' else 3, int(len(holds) * (0.2 if difficulty == 'hard' else 0.4)))
    want_flick = max(2 if difficulty == 'hard' else 3, int(len(holds) * (0.25 if difficulty == 'hard' else 0.35)))
    dirs = PARAMS[difficulty]['dirs']
    have_curve = sum(1 for n in holds if 'p' in n)
    have_flick = sum(1 for n in holds if 'd' in n)
    for n in sorted(holds, key=lambda h: -(h['e'] - h['b'])):
        if have_curve >= want_curve:
            break
        if 'p' in n or n['e'] - n['b'] < 1.25:
            continue
        lane = n['l']
        options = [1] if lane != 1 else [0, 2]
        if difficulty == 'extreme' and lane != 1:
            options = [2 - lane, 1]
        m0 = n['b'] + 0.5
        m1 = min(n['e'] - 0.25, m0 + max(0.5, (n['e'] - n['b']) * 0.4))
        for target in options:
            lanes_between = [L for L in range(min(lane, target), max(lane, target) + 1) if L != lane]
            conflicts = [o for o in notes if o is not n and (_occupied(o) & set(lanes_between))
                         and o['b'] < n['e'] and _end(o) > m0 - 0.25]
            if any(o['k'] in ('hold', 'stage') for o in conflicts) or len(conflicts) > (2 if difficulty == 'extreme' else 0):
                continue
            for o in conflicts:
                notes.remove(o)
            n['p'] = [[round(m0, 4), lane], [round(m1, 4), target]]
            have_curve += 1
            break
    for n in sorted(holds, key=lambda h: h['b']):
        if have_flick >= want_flick:
            break
        if 'd' in n or n not in notes:
            continue
        end = n['e']
        last_lane = int(round(n['p'][-1][1])) if 'p' in n else n['l']
        conflicts = [o for o in notes if o is not n and (
            (end - 0.2 <= o['b'] <= end + 0.3)
            or (({n['l'], last_lane} & _occupied(o)) and end <= o['b'] <= end + 0.75))]
        limit = 2 if difficulty == 'extreme' else 1
        if any(o['k'] in ('hold', 'stage') for o in conflicts) or len(conflicts) > limit:
            continue
        for o in conflicts:
            notes.remove(o)
        n['d'] = rnd.choice(dirs)
        have_flick += 1


def _occupied(n: dict) -> set[int]:
    s = {n['l']}
    for _, x in n.get('p', []):
        s.add(int(round(x)))
    return s


def _end(n: dict) -> float:
    return n.get('e', n['b'])


def _repair(notes: list[dict], spb: float) -> list[dict]:
    """Remove notas que violam regras (sobreposição na pista ou mais de duas ações simultâneas)."""
    out: list[dict] = []
    min_gap_b = min(0.09, spb * 0.2) / spb
    for n in notes:
        ok = True
        for o in out:
            if _occupied(o) & _occupied(n) and n['b'] < _end(o) + min_gap_b - 1e-9 and n['b'] >= o['b']:
                ok = False
                break
        if ok:
            simult = sum(1 for o in out if abs(o['b'] - n['b']) < 1e-6)
            holding = sum(1 for o in out if o['k'] == 'hold' and o['b'] < n['b'] - 1e-6 and o['e'] > n['b'] + 1e-6)
            if simult + holding + 1 > 2:
                ok = n['k'] == 'stage'
        if ok:
            out.append(n)
    return out


def summarize(chart: dict, spb: float) -> str:
    notes = chart['notes']
    kinds: dict[str, int] = {}
    for n in notes:
        kinds[n['k']] = kinds.get(n['k'], 0) + 1
    switch = sum(1 for n in notes if 'p' in n)
    hflick = sum(1 for n in notes if n['k'] == 'hold' and 'd' in n)
    span = (notes[-1]['b'] - notes[0]['b']) * spb if notes else 1
    return (f"{chart['difficulty']:8s} {len(notes):4d} notas  {len(notes) / span:4.2f}/s  "
            f"{kinds}  curvos={switch} hold+swipe={hflick}")
