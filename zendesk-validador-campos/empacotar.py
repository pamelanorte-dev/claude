"""Gera dist/validador-de-campos.zip pronto para upload como app privado no Zendesk."""
import json
import os
import zipfile

RAIZ = os.path.dirname(os.path.abspath(__file__))
ARQUIVOS = ['manifest.json']
for pasta in ('assets', 'translations'):
    for nome in sorted(os.listdir(os.path.join(RAIZ, pasta))):
        ARQUIVOS.append(f'{pasta}/{nome}')

json.load(open(os.path.join(RAIZ, 'manifest.json')))  # falha cedo se o manifest estiver quebrado
os.makedirs(os.path.join(RAIZ, 'dist'), exist_ok=True)
destino = os.path.join(RAIZ, 'dist', 'validador-de-campos.zip')
with zipfile.ZipFile(destino, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in ARQUIVOS:
        z.write(os.path.join(RAIZ, f), f)
print(f'{destino} ({len(ARQUIVOS)} arquivos)')
