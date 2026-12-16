// Time of arrival on every terminal line, in a gutter on the left.
//
// The pseudo console is told the terminal is STAMP_W columns narrower than it is, and
// everything it sends is shifted STAMP_W columns to the right: a carriage return also
// moves past the gutter, and absolute column moves get STAMP_W added. The time is then
// written into the gutter (cursor saved and restored around it, so the program's own
// position and colors are untouched) when the first visible character of a line arrives.

export const STAMP_W = 9; // "HH:MM:SS" + one space

const pad = (n) => String(n).padStart(2, "0");
export const hms = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Moves the cursor past the gutter: written before replaying a saved buffer. */
export const GUTTER = `\x1b[${STAMP_W}C`;

/** A gray time, for lines built by the app itself (group view). */
export const grayTime = (d) => (d ? `\x1b[90m${hms(d)}\x1b[0m ` : " ".repeat(STAMP_W));

export function createStamper() {
  let carry = ""; // an escape sequence cut between two chunks
  // After a resize the pseudo console repaints its whole screen. Those lines are old,
  // so for a moment they get no new time and the gutter is left as it is (hold()).
  let quietUntil = 0;
  let lineStart = true;
  // The cursor is on the program's first column (right after the gutter).
  let atCol1 = true;

  function feed(data, at) {
    const s = carry + data;
    carry = "";
    const quiet = Date.now() < quietUntil;
    const stamp = `\x1b7\x1b[1G\x1b[0;90m${hms(at)}\x1b8`;
    let out = "";
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\x1b") {
        if (i + 1 >= s.length) {
          carry = s.slice(i);
          break;
        }
        const next = s[i + 1];
        if (next === "[") {
          let j = i + 2;
          while (j < s.length && !(s.charCodeAt(j) >= 0x40 && s.charCodeAt(j) <= 0x7e)) j++;
          if (j >= s.length) {
            // Incomplete: wait for the rest, unless it is clearly not a sequence.
            if (s.length - i < 64) carry = s.slice(i);
            else out += s.slice(i);
            break;
          }
          out += csi(s.slice(i + 2, j), s[j]);
          i = j + 1;
          continue;
        }
        if (next === "]") {
          // OSC (window title...): up to BEL or ESC \
          let j = i + 2;
          while (j < s.length && s[j] !== "\x07" && !(s[j] === "\x1b" && s[j + 1] === "\\")) j++;
          if (j >= s.length) {
            if (s.length - i < 512) carry = s.slice(i);
            else out += s.slice(i);
            break;
          }
          const end = s[j] === "\x07" ? j + 1 : j + 2;
          out += s.slice(i, end);
          i = end;
          continue;
        }
        if ("()*+".includes(next)) {
          if (i + 2 >= s.length) {
            carry = s.slice(i);
            break;
          }
          out += s.slice(i, i + 3);
          i += 3;
          continue;
        }
        out += s.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "\r") {
        out += "\r" + GUTTER;
        lineStart = true;
        atCol1 = true;
        i++;
        continue;
      }
      if (ch === "\n") {
        out += "\n";
        lineStart = true;
        i++;
        continue;
      }
      if (ch < " " || ch === "\x7f") {
        out += ch;
        i++;
        continue;
      }
      // A run of visible text.
      let j = i + 1;
      while (j < s.length && s[j] >= " " && s[j] !== "\x1b" && s[j] !== "\x7f") j++;
      if (lineStart && !quiet) {
        out += stamp;
        lineStart = false;
      }
      atCol1 = false;
      out += s.slice(i, j);
      i = j;
    }
    return out;

    function csi(params, final) {
      const raw = `\x1b[${params}${final}`;
      if (/^[?<=>]/.test(params)) return raw; // private modes (cursor visibility...)
      const num = (v) => parseInt(v, 10) || 1;
      switch (final) {
        case "H":
        case "f": {
          const [row = "", col = ""] = params.split(";");
          lineStart = true;
          atCol1 = num(col) === 1;
          return `\x1b[${row};${num(col) + STAMP_W}${final}`;
        }
        case "G":
        case "`":
          atCol1 = num(params) === 1;
          return `\x1b[${num(params) + STAMP_W}${final}`;
        case "C":
        case "D":
          atCol1 = false;
          return raw;
        case "E":
        case "F":
          lineStart = true;
          atCol1 = true;
          return raw + GUTTER;
        case "A":
        case "B":
        case "d":
        case "e":
          lineStart = true;
          return raw;
        case "K":
          // Clearing the program's whole line (or from its first column) clears the
          // gutter too, or an old time would stay on an empty line.
          if (params === "1" || params === "2") {
            lineStart = true;
            return raw;
          }
          if (atCol1 && !quiet) {
            lineStart = true;
            return "\x1b[2K";
          }
          return raw;
        case "J":
          if (params === "1" || params === "2" || params === "3") lineStart = true;
          return raw;
        default:
          return raw;
      }
    }
  }

  feed.hold = (ms) => {
    quietUntil = Date.now() + ms;
  };
  return feed;
}
