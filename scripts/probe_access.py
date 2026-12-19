import subprocess,json,concurrent.futures as cf
B='https://www.fer.unizg.hr'
S=['materijali','obavijesti','predavanja','ispiti','laboratorijske_vjezbe','auditorne_vjezbe']
def st(u):
    o=subprocess.run(['curl','-sL','--max-time','30','-o','/dev/null','-w','%{http_code} %{url_effective}',B+u],capture_output=True).stdout.decode()
    c,_,e=o.partition(' '); return 'login' if 'secerror' in e else c
def f(c): return c,{s:st(f'/predmet/{c}/{s}') for s in S}
codes=open('subjects.txt').read().split()
with cf.ThreadPoolExecutor(8) as ex, open('probe.jsonl','w') as o:
    for c,d in ex.map(f,codes): o.write(json.dumps([c,d])+'\n')
