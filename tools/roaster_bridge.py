#!/usr/bin/env python3
"""Ximalaya roaster bridge: relays live readings from the roaster (ESP32) to the ERP.

Use it only when the ERP server cannot reach the roaster's Wi-Fi directly. Run it on a computer
next to the roaster that is on the same Wi-Fi AND on Tailscale (for example the Artisan laptop):

    python3 roaster_bridge.py

It asks once for the roaster password and the bridge token (shown in the ERP under
Live roast -> Roaster connection) and keeps them only in memory. It is READ-ONLY: it reads
/api/state?hb=0, which the firmware does not count as a controller, and never sends heat,
air or damper commands. Python 3.8+, no extra packages.
"""
import getpass
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROASTER = os.environ.get("ROASTER_URL", "http://ximalaya-roaster.local")
ERP = os.environ.get("ERP_URL", "https://wg-gw.tailb63588.ts.net:8444")
USER = os.environ.get("ROASTER_USER", "roaster")


def http(method, url, data=None, headers=None, form=False):
    body = None
    h = dict(headers or {})
    if data is not None:
        body = urllib.parse.urlencode(data).encode() if form else json.dumps(data).encode()
        h["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
    req = urllib.request.Request(url, data=body, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=4) as r:
            return r.status, r.read().decode(), r.headers.get("Set-Cookie")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace"), None


def main():
    password = os.environ.get("ROASTER_PASSWORD") or getpass.getpass(f"Roaster password for '{USER}': ")
    token = os.environ.get("ERP_BRIDGE_TOKEN") or getpass.getpass("ERP bridge token: ")
    cookie = None
    print(f"Relaying {ROASTER}  ->  {ERP}   (Ctrl+C to stop)")
    while True:
        wait = 2
        try:
            code, body, _ = http("GET", f"{ROASTER}/api/state?hb=0", headers={"Cookie": cookie} if cookie else None)
            if code == 401:
                code, _, setc = http("POST", f"{ROASTER}/api/login", {"user": USER, "pass": password}, form=True)
                if code != 200 or not setc:
                    print(f"Roaster refused the sign-in ({code}). Check the password."); time.sleep(30); continue
                cookie = setc.split(";")[0]
                continue
            if code != 200:
                print(f"Roaster answered {code}"); time.sleep(5); continue
            c2, b2, _ = http("POST", f"{ERP}/api/procurement/roasting/live/push", json.loads(body), headers={"X-Roaster-Token": token})
            if c2 == 401:
                print("The ERP refused the bridge token. Make a new one in the ERP and restart."); sys.exit(1)
            if c2 == 200 and not json.loads(b2).get("watching"):
                wait = 10   # nobody is watching: slow down
            print(f"\rBT {json.loads(body).get('bt')}  ET {json.loads(body).get('et')}  -> ERP {c2}   ", end="", flush=True)
        except (urllib.error.URLError, OSError) as e:
            print(f"\n{e}; retrying"); wait = 5
        time.sleep(wait)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped.")
