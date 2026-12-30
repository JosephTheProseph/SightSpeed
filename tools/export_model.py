"""Make src/assets/onset-model.{bin,json} from Google Magenta's Onsets and Frames checkpoint.

    pip install numpy
    python tools/export_model.py [folder for the 57 MB download]

The app only needs to know when keys are struck, so only the onset half of the network is kept. Its largest layer is
split into two thin ones and the weights are stored as 8-bit integers, which takes it from 57 MB to 2.9 MB. On 18
simulated performances that made no measurable difference (F1 0.960 against 0.958 for the full model).
"""
import json
import os
import sys
import urllib.request

import numpy as np

URL = 'https://storage.googleapis.com/magentadata/js/checkpoints/transcription/onsets_frames_uni/'
RANK = 160
BATCH_NORM_EPSILON = 1e-3


def checkpoint(folder):
    os.makedirs(folder, exist_ok=True)

    def fetch(name):
        path = os.path.join(folder, name)
        if not os.path.exists(path):
            urllib.request.urlretrieve(URL + name, path)
        with open(path, 'rb') as f:
            return f.read()

    manifest = json.loads(fetch('weights_manifest.json'))[0]
    data = np.frombuffer(b''.join(fetch(p) for p in manifest['paths']), np.float32)
    weights, at = {}, 0
    for entry in manifest['weights']:
        size = int(np.prod(entry['shape']))
        weights[entry['name']] = data[at:at + size].reshape(entry['shape'])
        at += size
    return weights


def onset_half(w):
    out = {}
    for i in range(3):
        # Fold each batch normalisation into the convolution before it.
        norm = f'onsets/conv{i}/BatchNorm/'
        gain = 1 / np.sqrt(w[norm + 'moving_variance'] + BATCH_NORM_EPSILON)
        out[f'conv{i}.w'] = w[f'onsets/conv{i}/weights'] * gain
        out[f'conv{i}.b'] = w[norm + 'beta'] - w[norm + 'moving_mean'] * gain
    u, s, v = np.linalg.svd(w['onsets/fc_end/weights'], full_matrices=False)
    root = np.sqrt(s[:RANK])
    out['fcA.w'] = u[:, :RANK] * root
    out['fcB.w'] = root[:, None] * v[:RANK]
    out['fcB.b'] = w['onsets/fc_end/biases']
    cell = 'onsets/cudnn_lstm/rnn/multi_rnn_cell/cell_0/cudnn_compatible_lstm_cell/'
    bias = w[cell + 'bias'].copy()
    bias[768:1152] += 1  # The forget gate's bias, which TensorFlow adds as it runs.
    out['lstm.w'] = w[cell + 'kernel']
    out['lstm.b'] = bias
    out['out.w'] = w['onsets/onset_probs/weights']
    out['out.b'] = w['onsets/onset_probs/biases']
    return out


def pack(tensors):
    header, blob = [], b''
    for name, a in tensors.items():
        a = a.astype(np.float32)
        entry = {'name': name, 'shape': list(a.shape), 'offset': len(blob)}
        if a.ndim > 1:
            # One scale for each output, which is the last axis.
            scale = np.maximum(np.abs(a).max(tuple(range(a.ndim - 1))), 1e-8) / 127
            q = np.clip(np.round(a / scale), -127, 127).astype(np.int8)
            padding = b'\0' * (-q.size % 4)
            entry |= {'type': 'int8', 'scale': len(blob) + q.size + len(padding)}
            blob += q.tobytes() + padding + scale.astype(np.float32).tobytes()
        else:
            entry['type'] = 'float32'
            blob += a.tobytes()
        header.append(entry)
    return header, blob


if __name__ == '__main__':
    header, blob = pack(onset_half(checkpoint(sys.argv[1] if len(sys.argv) > 1 else 'checkpoint')))
    assets = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets')
    with open(os.path.join(assets, 'onset-model.bin'), 'wb') as f:
        f.write(blob)
    with open(os.path.join(assets, 'onset-model.json'), 'w') as f:
        json.dump(header, f)
    print(f'{len(blob) / 1e6:.2f} MB')
