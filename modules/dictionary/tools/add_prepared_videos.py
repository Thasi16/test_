"""Attach prepared H.264 clips (one per word) to syllabus words without a video.

Input folder: manifest.json plus out/<video_id>.mp4. Each manifest row holds gloss,
video, video_id, sha256 (original file) and web_sha256 (prepared file).
Needs only the Python standard library. Existing videos are never replaced.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import unicodedata

ROOT = Path(__file__).resolve().parents[3]


def main(source):
    path = ROOT / 'data/curriculum.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    rows = {unicodedata.normalize('NFC', row['gloss']): row
            for row in json.loads((source / 'manifest.json').read_text(encoding='utf-8'))}
    added = 0
    for sign in data['signs']:
        if sign['lesson'] is None or sign.get('video'):
            continue
        gloss = unicodedata.normalize('NFC', sign.get('source_gloss') or sign['word']['vi'])
        row = rows[gloss]  # A missing word must stop the import.
        clip = source / 'out' / (row['video_id'] + '.mp4')
        if hashlib.sha256(clip.read_bytes()).hexdigest() != row['web_sha256']:
            raise ValueError('Prepared video changed: ' + str(clip))
        target = ROOT / 'static/media/local-videos' / (sign['slug'] + '.mp4')
        if target.exists():
            raise ValueError('Refusing to overwrite: ' + str(target))
        shutil.copyfile(clip, target)
        sign.update(video='/static/media/local-videos/' + target.name,
                    collection='local-videos', status='sample')
        sign['source'] = {'directory': 'grouped_by_gloss', 'relative_path': row['video'],
                          'sha256': row['sha256'], 'web_sha256': row['web_sha256'],
                          'web_codec': 'h264'}
        added += 1
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('Added', added, 'videos')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    main(parser.parse_args().source)
