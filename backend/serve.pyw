"""Run the server with no window, for starting at Windows login. Output goes to server.log, replaced on each start."""
import os
import sys

here = os.path.dirname(os.path.abspath(__file__))
os.chdir(here)  # .env and originx.db are found relative to this folder
sys.path.insert(0, here)
sys.stdout = sys.stderr = open("server.log", "w", encoding="utf-8", buffering=1)  # pythonw has no console

import uvicorn  # noqa: E402

uvicorn.run("originx.main:app", port=8000, access_log=False)
