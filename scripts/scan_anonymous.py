import re,json,subprocess,sys,urllib.parse,concurrent.futures as cf
B='https://www.fer.unizg.hr'
def curl(u,extra=()):
    r=subprocess.run(["curl","-sL","--max-time","40","-w","\n@@%{http_code} %{url_effective}",*extra,B+u],capture_output=True)
    t=r.stdout.decode('utf-8','replace'); body,_,meta=t.rpartition('\n@@')
    code,_,eff=meta.partition(' '); return body,code,eff
def repos(h):
    files=[]
    for m in re.finditer(r'quiltRepositoryBrowser\("[^"]+",\s*',h):
        try: o,_=json.JSONDecoder().raw_decode(h[m.end():])
        except Exception: continue
        def w(n):
            if n.get('type')=='file' and n.get('path','').startswith('/_download'): files.append((n['path'],int(n.get('size') or 0)))
            for c in n.get('items') or []: w(c)
        w(o)
    files+= [(p,0) for p in re.findall(r'href="(/_download/repository/[^"]+)"',h)]
    return files
def subject(code):
    res={'code':code,'pages':{},'files':set(),'bytes':0}
    h,c,eff=curl(f'/predmet/{code}')
    if 'secerror' in eff: res['main']='login'; return res
    res['main']=c
    t=re.search(r'<title>([^<]*)',h); res['title']=t.group(1).strip() if t else ''
    subs=sorted(set(re.findall(rf'href="(/predmet/{code}/[^"?#]+)"',h)))
    sizes={}
    for p,s in repos(h): sizes[p]=max(s,sizes.get(p,0))
    for sp in subs:
        sh,sc,se=curl(sp)
        st='login' if 'secerror' in se or '/login' in se else sc
        fs=repos(sh) if st=='200' else []
        for p,s in fs: sizes[p]=max(s,sizes.get(p,0))
        res['pages'][sp]=(st,len(fs))
    res['files']=sorted(sizes); res['bytes']=sum(sizes.values())
    if sizes:
        p=res['files'][0]
        _,dc,de=curl(urllib.parse.quote(p),("-o","/dev/null","-r","0-0"))
        res['dl']='login' if 'login' in de else dc
    return res
codes=open('subjects.txt').read().split()
out=open('scan.jsonl','w')
with cf.ThreadPoolExecutor(6) as ex:
    for i,r in enumerate(ex.map(subject,codes)):
        out.write(json.dumps(r,ensure_ascii=False)+'\n'); out.flush()
        if i%50==0: print(i,file=sys.stderr,flush=True)
