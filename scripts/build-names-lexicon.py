#!/usr/bin/env python3
"""Builds ios/App/App/g2p-model/names.txt: the words in the CMU Pronouncing Dictionary (BSD license)
that Kokoro's own word list lacks, mostly names, in Kokoro's phonemes.
Usage: build-names-lexicon.py <lexicon-us-en.txt>   (needs: pip install cmudict)"""
import os, re, sys
import cmudict
V = {'AA': 'ɑ', 'AE': 'æ', 'AH': 'ʌ', 'AO': 'ɔ', 'AW': 'W', 'AY': 'I', 'EH': 'ɛ', 'ER': 'ɜɹ', 'EY': 'A', 'IH': 'ɪ', 'IY': 'i', 'OW': 'O', 'OY': 'Y', 'UH': 'ʊ', 'UW': 'u'}
C = {'B': 'b', 'CH': 'ʧ', 'D': 'd', 'DH': 'ð', 'F': 'f', 'G': 'ɡ', 'HH': 'h', 'JH': 'ʤ', 'K': 'k', 'L': 'l', 'M': 'm', 'N': 'n', 'NG': 'ŋ', 'P': 'p', 'R': 'ɹ', 'S': 's', 'SH': 'ʃ', 'T': 't', 'TH': 'θ', 'V': 'v', 'W': 'w', 'Y': 'j', 'Z': 'z', 'ZH': 'ʒ'}
ONSET2 = {'pl', 'pɹ', 'bl', 'bɹ', 'tɹ', 'dɹ', 'kl', 'kɹ', 'ɡl', 'ɡɹ', 'fl', 'fɹ', 'θɹ', 'ʃɹ', 'sp', 'st', 'sk', 'sm', 'sn', 'sl', 'sw', 'tw', 'dw', 'kw', 'ɡw', 'hj', 'kj', 'mj', 'fj', 'bj', 'pj', 'vj', 'spl', 'spɹ', 'stɹ', 'skɹ', 'skw'}

def convert(ph):
    out = []  # (text, is_vowel, stress)
    for p in ph:
        m = re.match(r'([A-Z]+)(\d?)$', p)
        b, s = m.group(1), m.group(2)
        if b in V:
            t = V[b]
            if s == '0': t = {'AH': 'ə', 'ER': 'əɹ'}.get(b, t)
            out.append((t, True, s))
        else: out.append((C[b], False, ''))
    # Stress marks sit right before the vowel, as in Kokoro's list.
    r = ''
    for i, (t, v, s) in enumerate(out):
        if v and s in '12' and s: r += 'ˈ' if s == '1' else 'ˌ'
        # American flap: t between a vowel (or r) and an unstressed vowel.
        if t == 't' and 0 < i < len(out) - 1 and (out[i-1][1] or out[i-1][0] == 'ɹ') and out[i+1][1] and out[i+1][2] == '0' : t = 'ɾ'
        r += t
    return r

have = {l.split(' ', 1)[0] for l in open(sys.argv[1], encoding='utf8')}
rows = []
for w, prons in sorted(cmudict.dict().items()):
    if w in have or not re.fullmatch(r"[a-z]+(?:'[a-z]+)?", w) or len(w) < 3 or w.endswith("'s"): continue
    # Plain plurals of listed words follow the rules in EnglishG2P.
    if w.endswith('s') and (w[:-1] in have): continue
    rows.append(f'{w} {convert(prons[0])}')
dst = os.path.join(os.path.dirname(__file__), '..', 'ios/App/App/g2p-model/names.txt')
open(dst, 'w', encoding='utf8').write('\n'.join(rows) + '\n')
print(len(rows), 'words', os.path.getsize(dst), 'bytes')
