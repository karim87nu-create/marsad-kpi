#!/usr/bin/env python3
"""Central, offline provisioning from the one-shot verified sqlcmd survey. No network/credentials."""
import argparse, hashlib, json, pathlib, re
def build(text, branch, thumb, identity_only=False):
    assert branch in (1,2,3), 'unsupported branch'
    if not re.fullmatch(r'[a-fA-F0-9]{40}', thumb): raise ValueError('approved signer thumbprint required')
    lines=[s.strip() for s in text.splitlines()]
    ids=[x.split('|') for x in lines if x.startswith('I|')]
    db=[x.split('|',1)[1] for x in lines if x.startswith('DBHASH|')]
    r=[x.split()[1:] for x in lines if re.match(r'^R\s+',x)]
    # SQL Server 2005 has no SHA-256: its survey prints the database GUID, hashed here exactly as Read-LocalApex.ps1 does.
    guid=[x.split('|',1)[1] for x in lines if x.startswith('G|')]
    if guid and not db:
        if len(guid)!=1 or not re.fullmatch('[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',guid[0]) or not guid[0].strip('0-'): raise ValueError('database GUID not reported')
        # A copied grid may be cut: the last line says how many came before it.
        whole=[x for x in lines if x]; start=[i for i,x in enumerate(whole) if x.startswith('MARSAD-SURVEY-2005|')]; end=[x for x in whole if x.startswith('END|')]
        if len(start)!=1 or len(end)!=1 or whole.index(end[0])-start[0]!=int(end[0][4:]): raise ValueError('survey copied incompletely')
        if len(ids)==1 and len(ids[0])==5: db=[hashlib.sha256('|'.join(v.strip().lower() for v in [*ids[0][1:4],guid[0]]).encode('utf-8')).hexdigest()]
    if len(ids)!=1 or len(ids[0])!=5 or len(db)!=1 or not re.fullmatch('[a-fA-F0-9]{64}',db[0]):
        raise ValueError('incomplete or ambiguous identity')
    _, server,machine,catalog,version=ids[0]
    if not all(v.isascii() for v in [server,machine,catalog]) or not re.fullmatch('[A-Za-z0-9][A-Za-z0-9-]{0,62}',machine):
        raise ValueError('survey hash format/hostname must be verified')
    part=server.split('\\')
    if len(part)>2 or part[0].lower()!=machine.lower() or not re.fullmatch('[A-Za-z0-9_-]{1,64}',catalog):
        raise ValueError('host/instance/catalog mismatch')
    instance=part[1] if len(part)==2 else 'MSSQLSERVER'
    if not re.fullmatch('[A-Za-z0-9_]{1,32}',instance): raise ValueError('unsupported instance')
    if len(r)!=1 or len(r[0])!=6 or any(x not in ('0','1') for x in r[0]):
        raise ValueError('survey account rights not reported')
    surveyed_reader=all(x=='0' for x in r[0])
    if not surveyed_reader and not identity_only:
        raise ValueError('administrative survey can establish identity only; explicitly require a dedicated reader')
    rows=[x[2:] for x in lines if x.startswith('S|')]
    if not 1<=len(rows)<=4000 or any(len(x.split('|'))!=9 for x in rows) or len(set(rows))!=len(rows):
        raise ValueError('incomplete schema evidence')
    fields={(x.split('|')[1],x.split('|')[3]) for x in rows}
    if not all((t,col) in fields for t,col in [('Counter','num'),('Counter','BranchNo'),('Counter','OrderDate'),('Counter','ShiftNo'),('Orders_M_Daily','BranchNo'),('Orders_M_Daily','OrderDate')]):
        raise ValueError('required schema fields missing')
    # Current sample corroborates branch visibility; never infer POS or operational business date from Counter.
    samples=[m.groups() for x in lines if (m:=re.fullmatch(r'O\s+(\d+)\s+(\d+)',x))]
    found=[p for p in samples if int(p[0])==branch and int(p[1])>0]
    if len(found)!=1: raise ValueError('current branch order sample not found')
    return {'spec':'marsad.apex.branch.provision-v1','branchNo':branch,'host':machine,'instance':instance,'database':catalog,'surveyReadOnlyAccount':surveyed_reader,
            'dbIdentityHash':db[0].lower(),'schemaFingerprint':hashlib.sha256('\n'.join(rows).encode('utf-8')).hexdigest(),'publisherThumbprint':thumb.upper()}
def main():
    p=argparse.ArgumentParser();p.add_argument('survey',type=pathlib.Path);p.add_argument('--branch',type=int,required=True);p.add_argument('--identity-only',action='store_true',help='administrative survey: identity only; installer still requires a dedicated read-only login');p.add_argument('--signer-thumbprint',required=True);p.add_argument('--output',type=pathlib.Path,required=True);a=p.parse_args()
    data=a.survey.read_bytes()
    if len(data)>2_000_000: raise ValueError('survey too large')
    text=data.decode('utf-16') if data.startswith((b'\xff\xfe',b'\xfe\xff')) else data.decode('utf-8-sig')
    out=build(text,a.branch,a.signer_thumbprint,a.identity_only)
    with a.output.open('x',encoding='utf-8') as f: json.dump(out,f,ensure_ascii=False,indent=2); f.write('\n')
if __name__=='__main__': main()
