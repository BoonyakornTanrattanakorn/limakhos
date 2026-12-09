
import { san2alg, san2tca } from 'draughts'

function renderSan(san: San, coordSystem?: boolean | number) {
  if (!san) return '';
  // coordSystem: true / 1 = algebraic, 2 = TCA numbers (Thai), anything else = field numbers
  const algebraic = coordSystem === true || coordSystem === 1,
    lowerSan = coordSystem === 2 ? san2tca(san.toLowerCase()) : san.toLowerCase(),
    isCapture = lowerSan.includes('x');
  let fields = algebraic ? (san2alg(lowerSan) || lowerSan).split(isCapture ? ':' : '-') : lowerSan.split(isCapture ? 'x' : '-');
  if (fields.length <= 1) return san;
  if (algebraic) {
    fields = fields.map(s => 
      s.split('').map(c => {
        const code = c.charCodeAt(0);
        if (code > 48 && code < 58) return c; // 1-8
        if (code > 96 && code < 105) return c.toUpperCase();
        return c;
      }).join(' ')
    );
  }
  if (isCapture) return [fields[0], 'takes', ...fields.slice(1)].join(' ');
  else return fields.join(' ');
}

export function say(text: string, cut: boolean) {
  const msg = new SpeechSynthesisUtterance(text);
  if (cut) speechSynthesis.cancel();
  window.lidraughts.sound.say(msg);
}

function trimField(f: string) {
  return f.startsWith('0') ? f.slice(1) : f;
}

export function step(s: { san?: San, uci?: Uci }, cut: boolean, captureFrom?: Key, coordSystem?: boolean | number) {
  if (captureFrom && s.uci && s.uci.length >= 4) {
    const san = trimField(captureFrom) + 'x' + trimField(s.uci.slice(-2));
    say(renderSan(san, coordSystem), cut);
  } else {
    say(s.san ? renderSan(s.san, coordSystem) : 'Game start', cut);
  }
}
