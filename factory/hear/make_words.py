"""Makes gps-os/hear/words.txt: how common words and the words of place names sound in French and in English.
   pip install phonemizer-fork espeakng-loader wordfreq;  python make_words.py tilewords.json vocab.json ../../gps-os/hear/words.txt
   tilewords.json: {word: count} from the names of the map (OpenStreetMap). The sounds are written by eSpeak NG; only its output is kept."""
import sys,json,re,collections
import espeakng_loader
from phonemizer.backend.espeak.wrapper import EspeakWrapper as EW
EW.set_library(espeakng_loader.get_library_path());EW.set_data_path(espeakng_loader.get_data_path())
from phonemizer.backend import EspeakBackend as B
from phonemizer.separator import Separator
from wordfreq import top_n_list
T=json.load(open(sys.argv[1]));V=json.load(open(sys.argv[2]))
W=[w for w,c in T.items() if c>=3 and len(w)>1]+top_n_list('fr',9000)+top_n_list('en',9000)
W=[w for w in dict.fromkeys(W) if re.fullmatch(r"[a-zà-öø-ÿœæ]+",w)]
sp=Separator(phone=' ',word='|',syllable='')
FR=set('a ɑ̃ ɛ ɛ̃ e ə i o ɔ ɔ̃ ø œ œ̃ u y b d f ɡ k l m n ɲ p ʁ s ʃ t v z ʒ j w ŋ'.split())
def ph(l):
  out=[]
  for w,x in zip(W,B(l,with_stress=False,language_switch='remove-flags').phonemize(W,separator=sp,strip=True)):
    o=[]
    for p in x.replace('|',' ').split():
      q=p if p in V else p.replace('ː','')
      o+=[q] if q in V else [c for c in q if c in V]
    if l=='fr-fr':
      o=['ʁ' if c=='r' else c.replace('ː','') for c in o]
      if not o or any(c not in FR for c in o):o=[] # eSpeak took it for an English word: sound.js reads it
    out.append(o)
  return out
f,e=ph('fr-fr'),ph('en-us')
P=sorted({p for l in (f,e) for o in l for p in o});I={p:chr(48+i) for i,p in enumerate(P)}
assert len(P)<300
with open(sys.argv[3],'w') as h:
  h.write(' '.join(P)+'\n')
  for w,a,b in zip(W,f,e):h.write(w+'\t'+''.join(I[p] for p in a)+'\t'+''.join(I[p] for p in b)+'\n')
print(len(W),'words',len(P),'sounds',sum(1 for a in f if not a),'without French')
