import re,urllib.request,concurrent.futures as cf
B='https://www.fer.unizg.hr'
def get(u):
    import subprocess; return subprocess.run(["curl","-sL","--max-time","30",B+u],capture_output=True).stdout.decode("utf-8","replace")
def _old(u):
    try: return urllib.request.urlopen(urllib.request.Request(B+u,headers={'User-Agent':'Mozilla/5.0 research'}),timeout=30).read().decode('utf-8','replace')
    except Exception as e: return ''
seen=set(); front=['/studiji']; subj=set()
for depth in range(4):
    front=[u for u in front if u not in seen]; seen.update(front)
    nxt=[]
    with cf.ThreadPoolExecutor(8) as ex:
        for h in ex.map(get,front):
            subj.update(re.findall(r'href="/predmet/([a-z0-9_]+)["/?]',h))
            nxt+= [u for u in re.findall(r'href="(/studiji/[^"?#]*)"',h) if 'upisi' not in u and u.count('/')<=5]
    front=list(set(nxt)); print(depth,len(seen),len(subj))
open('subjects.txt','w').write('\n'.join(sorted(subj)))
