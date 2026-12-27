import asyncio
import contextlib
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import api, auth
from .config import get_settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    task = None
    if get_settings().run_scanner:
        from .scanner import run_forever

        task = asyncio.create_task(run_forever())
    yield
    if task:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="ORIGINX", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[o for o in [get_settings().extension_origin] if o],
                   allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["Authorization", "Content-Type"])
app.include_router(auth.router)
app.include_router(api.router)
