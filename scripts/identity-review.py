"""Read-only review of the current Bridge container. No API calls or database access."""
import collections
import json
import subprocess
import sys


def review(lines):
    queued = {}
    totals = collections.Counter()
    for line in lines:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        if event.get("component") == "resume-audit":
            if event.get("source") == "bridge_scrobble" and 200 <= (event.get("status") or 0) < 300:
                totals["acknowledged"] += 1
            elif event.get("source") == "trakt_playback":
                totals["observed"] += 1
        if event.get("component") != "identity":
            continue
        if event.get("policy") != "shadow" or event.get("written", 0) != 0:
            totals["unsafe_or_unknown"] += 1
        if event.get("hold"):
            reason = str(event["hold"])
            totals["hold_" + (reason if reason.isidentifier() and len(reason)<40 else "other")] += 1
            continue
        serial = event.get("serial")
        if event.get("phase") == "queued":
            queued[serial] = (event.get("season"), event.get("episode"))
            totals["queued"] += 1
        elif serial in queued and event.get("mode") in ("resume","rewatch","completion") and event.get("written")==0:
            mode = event["mode"]
            totals[mode] += 1
            totals["candidate_links"] += event.get("candidates",0)
            print("S/E", *queued.pop(serial), mode, "candidates", event.get("candidates"), "written",event["written"])
    print("SUMMARY",json.dumps(dict(totals),sort_keys=True))
    for name in ("acknowledged","resume","rewatch","candidate_links"):
        if not totals[name]:
            print("NO EVIDENCE",name)
    return totals


def main():
    data = json.loads(subprocess.check_output(["sudo","docker","inspect","trakt-bridge"]))[0]
    env = dict(x.split("=",1) for x in data["Config"]["Env"] if "=" in x)
    mounts = {m["Destination"]:m for m in data["Mounts"]}
    version = subprocess.check_output(["sudo","docker","exec",data["Id"],"node","-p","require('./package.json').version"], text=True).strip()
    print("VERSION",version,"HEALTH",data["State"].get("Health",{}).get("Status"),"MODE",env.get("IDENTITY_MODE","off"))
    if (version!="1.6.0-rc.1" or env.get("IDENTITY_MODE")!="shadow" or env.get("RESUME_AUDIT")!="true"
        or data["State"].get("Health",{}).get("Status")!="healthy"
        or any(mounts.get(path,{}).get("RW") is not False for path in ("/aio-data","/run/identity"))):
        sys.exit("HOLD runtime")
    for unit,expected in [("hd-identity44.service","active"),("hd-w02-match.timer","inactive"),("hd-identity-discovery43.timer","inactive")]:
        state = subprocess.run(["systemctl","is-active",unit],capture_output=True,text=True).stdout.strip()
        print(unit,state)
        if state!=expected:
            sys.exit("HOLD writer or timer")
    with subprocess.Popen(["sudo","docker","logs","--since",data["State"]["StartedAt"],data["Id"]],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,errors="replace") as proc:
        totals=review(proc.stdout)
        if proc.wait() or totals["unsafe_or_unknown"]:
            sys.exit("HOLD inspect logs")
    print("Review actual playback and both CW clients before any writer change.")


if __name__=="__main__":
    main()
