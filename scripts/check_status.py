import urllib.request
import sys

try:
    with urllib.request.urlopen('http://127.0.0.1:5000/api/status', timeout=5) as resp:
        print(resp.read().decode())
except Exception as e:
    print('ERROR:', e)
    sys.exit(2)
