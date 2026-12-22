"""Optional Telegram alert sender. Secrets only in GitHub Actions env."""
import json, os, urllib.request, urllib.parse
from pathlib import Path
def main():
    token=os.environ.get('TELEGRAM_BOT_TOKEN','').strip()
    chat=os.environ.get('TELEGRAM_CHAT_ID','').strip()
    if not token or not chat:
        print('Telegram alerts not configured; website alerts still available.')
        return
    data=json.loads((Path(__file__).resolve().parent/'site'/'data.json').read_text())
    events=data.get('alert_events',[])
    if not events:return
    lines=['Portfolio Lab：新進入價格區間（研究參考）']
    for e in events:
        lines.append(f"{e['ticker']} {e['price']:.2f} {e.get('currency') or ''}｜{'買進參考' if e['zone']=='buy' else '高估警戒'} {e['threshold']:.2f}")
    lines.append('公共預設估值，不包含私人股數、成本或私人假設；非交易指令。')
    # Telegram message limit; send small batches for larger lists.
    text='\n'.join(lines)
    chunks=[];current=''
    for line in text.splitlines():
        if len(current)+len(line)+1>3500:chunks.append(current);current=''
        current+=line+'\n'
    if current:chunks.append(current)
    try:
        for chunk in chunks:
            req=urllib.request.Request(f'https://api.telegram.org/bot{token}/sendMessage',data=urllib.parse.urlencode({'chat_id':chat,'text':chunk}).encode(),method='POST')
            with urllib.request.urlopen(req,timeout=15) as r:
                if not json.loads(r.read()).get('ok'):raise ValueError('send failed')
        print('Telegram alert sent.')
    except Exception:
        # Never log URL / credentials or response bodies.
        print('Telegram alert delivery failed; check bot/chat secrets. Website alert remains available.')
if __name__=='__main__':main()
