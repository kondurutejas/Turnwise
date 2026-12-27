"""Fit a small supervised example ranker on the cloud VM, using synthetic text only."""
from pathlib import Path
import json
import os
import numpy as np
from privacy import features

ROOT=Path(__file__).resolve().parent
labels=["work","private","uncertain"]
rows=[line.split("\t",1) for line in (ROOT/"training/privacy.tsv").read_text().splitlines()
      if line.strip() and not line.startswith("#")]
vocab=sorted(set().union(*(features(text) for _,text in rows)))
idx={word:i for i,word in enumerate(vocab)}
x=np.zeros((len(rows),len(vocab)))
for i,(_,text) in enumerate(rows):
    x[i,[idx[g] for g in features(text)]]=1
x/=np.maximum(1,np.linalg.norm(x,axis=1,keepdims=True))
y=np.eye(3)[[labels.index(label) for label,_ in rows]]
weights=x.T@np.linalg.solve(x@x.T+0.5*np.eye(len(rows)),y)
out=ROOT/"mobile_state/privacy-ranker.json"
out.parent.mkdir(mode=0o700,exist_ok=True)
tmp=out.with_suffix(".tmp")
tmp.write_text(json.dumps(dict(labels=labels,weights=dict(zip(vocab,weights.round(6).tolist())))))
os.replace(tmp,out)
print("Fitted privacy example ranker on",len(rows),"labeled examples.")
