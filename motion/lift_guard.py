"""Reject sustained or transient crushed subjects in this particular bright workshop."""
import subprocess, itertools

def scan(ff, source, count, centres=None):
    # Bound memory independent of render resolution. Exclude title, labels and captions.
    if centres is not None and (len(centres)!=count or any(not (.02<x<.98 and .02<y<.98) for x,y in centres)):
        raise ValueError('人物投影记录不完整')
    filt='scale=270:480:flags=area,format=gray'
    if centres is None:filt+=',crop=270:218:0:124'
    raw = subprocess.run([ff, '-v', 'error', '-xerror', '-nostdin', '-i', str(source),
        '-an', '-vf', filt,
        '-frames:v', str(count+1), '-fps_mode','passthrough','-f','rawvideo','-'],
        capture_output=True, timeout=600, check=True).stdout
    area = 270*218
    stride=270*480 if centres is not None else area
    if len(raw) != count*stride:
        raise ValueError('三维画面缺帧或重复，已停止发布')
    bad = []
    for index in range(count):
        offset=index*stride
        if centres is not None:
            # Mill scale and track marks are dark. Also inspect the near worker
            # directly at the projected chest, even when it is outside the centre crop.
            x,y=centres[index]
            center=offset+int(y*480)*270+int(x*270)
            patch=b''.join(raw[center+j*270-4:center+j*270+5] for j in range(-4,5))
            if sum(v<6 for v in patch)>36 or max(patch)<16:
                bad.append(index)
                continue
            offset+=124*270
        buf = raw[offset:offset+area]
        crushed = sum(buf.count(bytes([v])) for v in range(6))
        clipped = sum(buf.count(bytes([v])) for v in range(250,256))
        if clipped > area*.18 or crushed > area*(.06 if centres is not None else .006) or min(buf)>235 or max(buf)<45:
            bad.append(index)
    return bad

def ranges(frames):
    return [(a[0],a[-1]+1) for _,group in itertools.groupby(enumerate(frames),lambda e:e[1]-e[0])
            for a in [[f for _,f in group]]]

def enforce(ff, source, count, fade=0,centres=None):
    bad = [i for i in scan(ff, source, count,centres) if i<count-fade]
    if bad:
        raise ValueError('疑似人物变黑或曝光异常，未发布。帧号从 0 开始 '+str(ranges(bad)[:10]))
    return dict(frames=count,blackoutFrames=0)
