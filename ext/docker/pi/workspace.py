"""Docker exec only. No listener, model configuration or project code runs as root."""
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import stat
import sys
import time

root = Path('/workspaces')
active = root / '.active'
counter = root / '.next'
runtime = Path('/run/si')


def write(path, text):
    tmp = root / '.writing'
    tmp.write_text(text)
    os.replace(tmp, path)


def reserve():
    uid = int(counter.read_text()) if counter.exists() else 10001
    if not 10001 <= uid <= 30000:
        raise ValueError('workspace limit')
    write(counter, str(uid + 1))
    return uid


def protect(path, uid):
    path.mkdir(mode=0o700)
    os.chown(path, uid, uid)


def copy(source, target, uid):
    # An offline helper mounts only a read-only legacy home and the user
    # volume. Never follow project symlinks, copy devices or reuse hard links.
    for entry in source.iterdir():
        dest = target / entry.name
        mode = entry.lstat().st_mode
        if stat.S_ISDIR(mode):
            dest.mkdir(mode=0o700)
            copy(entry, dest, uid)
        elif stat.S_ISREG(mode):
            shutil.copyfile(entry, dest)
            dest.chmod(0o600 | (mode & 0o100))
        elif stat.S_ISLNK(mode):
            dest.symlink_to(os.readlink(entry))
        else:
            continue
        os.chown(dest, uid, uid, follow_symlinks=False)


def create(path, legacy):
    uid = reserve()
    stage = root / '.staging'
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(mode=0o700)
    home = stage / 'home'
    home.mkdir(mode=0o700)
    if legacy:
        copy(Path('/legacy'), home, uid)
    project = home / 'project'
    if not project.exists():
        protect(project, uid)
    if not stat.S_ISDIR(project.lstat().st_mode):
        raise ValueError('invalid project')
    os.chown(home, uid, uid)
    (stage / 'uid').write_text(str(uid))
    # Workers can change permissions inside their home, never on this gate.
    stage.chmod(0o710)
    os.chown(stage, 0, uid)
    stage.rename(path)


def terminate(uid):
    # Include detached children and never signal a different project.
    for attempt in range(50):
        found = False
        for path in Path('/proc').glob('[0-9]*'):
            try:
                if path.stat().st_uid != uid:
                    continue
                with os.fdopen(os.pidfd_open(int(path.name)), 'rb') as handle:
                    if path.stat().st_uid == uid:
                        signal.pidfd_send_signal(handle.fileno(), signal.SIGTERM if attempt < 20 else signal.SIGKILL)
                        found = True
            except (ProcessLookupError, FileNotFoundError):
                pass
        if not found:
            return
        time.sleep(0.1)
    raise RuntimeError('project still busy')


def manage(action, name):
    current = json.loads(active.read_text()) if active.exists() else {}
    if action == 'list':
        names = (p.name for p in root.iterdir() if not p.name.startswith('.') and
                 p.name != 'default' and (p / 'uid').is_file())
        return ['default', *sorted(names)]
    if action == 'status':
        return current
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,63}', name):
        raise ValueError('project')
    path = root / name
    marker = root / ('.deleted-' + name)
    if action == 'exists':
        return path.exists() or marker.exists()
    if action == 'import':
        if not path.exists() and not marker.exists():
            create(path, True)
        return True
    if action == 'delete':
        if name == 'default' or current.get('project') != name or not path.exists():
            raise ValueError('stale deletion')
        uid = int((path / 'uid').read_text())
        if uid != current['uid']:
            raise ValueError('stale owner')
        terminate(uid)
        marker.touch()
        trash = root / ('.trash-' + str(uid))
        path.rename(trash)
        write(active, json.dumps({'previous': current.get('previous')}))
        shutil.rmtree(trash)
        shutil.rmtree(runtime / str(uid), ignore_errors=True)
        return True
    if action != 'open':
        raise ValueError('action')
    if not path.exists():
        create(path, False)
    uid = int((path / 'uid').read_text())
    temp = runtime / str(uid)
    if not temp.exists():
        protect(temp, uid)
    if current.get('project') != name:
        current = dict(project=name, uid=uid, epoch=secrets.token_hex(32), previous=current.get('uid', current.get('previous')))
        write(active, json.dumps(current))
    return current


if __name__ == '__main__':
    os.umask(0o022)
    with (root / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        print(json.dumps(manage(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else '')))
