from ctypes import windll
from http.client import HTTPConnection, HTTPException
import re
import shutil
import subprocess
import sys
import time
import webbrowser


PORT = 13217
WORKBENCH_URL = f"http://127.0.0.1:{PORT}/"
WORKBENCH_TITLE = "<title>程序员藏宝阁 · 店主工作台</title>".encode()


def board_ready():
    connection = HTTPConnection("127.0.0.1", PORT, timeout=1)
    try:
        connection.request("GET", "/")
        response = connection.getresponse()
        return response.status == 200 and WORKBENCH_TITLE in response.read(8192)
    except (OSError, HTTPException):
        return False
    finally:
        connection.close()


def open_workbench(target):
    if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*", target):
        raise ValueError("快捷方式中的服务器地址无效。")
    if not board_ready():
        ssh = shutil.which("ssh.exe")
        if not ssh:
            raise RuntimeError("找不到 Windows OpenSSH，请检查电脑的 SSH 客户端。")
        connection = subprocess.Popen([
            ssh, "-N", "-T", "-o", "BatchMode=yes",
            "-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no",
            "-o", "ForwardAgent=no", "-o", "ExitOnForwardFailure=yes",
            "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=20",
            "-o", "ServerAliveCountMax=2", "-L", f"127.0.0.1:{PORT}:127.0.0.1:3217",
            target,
        ], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
           creationflags=subprocess.CREATE_NO_WINDOW)
        deadline = time.monotonic() + 14
        while not board_ready():
            if time.monotonic() >= deadline or connection.poll() is not None:
                if connection.poll() is None:
                    connection.terminate()
                    connection.wait(timeout=3)
                raise RuntimeError("未能打开店主工作台的私有连接。请检查网络后双击重试。")
            time.sleep(0.25)
    if not webbrowser.open(WORKBENCH_URL):
        raise RuntimeError(f"私有连接已就绪，请在浏览器打开 {WORKBENCH_URL}")


if __name__ == "__main__":
    try:
        open_workbench(sys.argv[1] if len(sys.argv) == 2 else "")
    except (OSError, subprocess.SubprocessError, RuntimeError, ValueError) as error:
        windll.user32.MessageBoxW(0, str(error), "程序员藏宝阁 · 店主工作台", 0x10)
