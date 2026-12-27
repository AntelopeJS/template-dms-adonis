import { EventEmitter, on, once } from "node:events";
import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { addressPort } from "./server-process";

const MAIL_TIMEOUT_MS = 10_000;
const NEW_MAIL = "mail";

/** Speaks just enough SMTP to receive a mail, and passes on its lines. */
async function receive(
  socket: Socket,
  deliver: (mail: string) => void,
): Promise<void> {
  const say = (line: string) => socket.write(`${line}\r\n`);
  let mail: string[] | undefined;
  say("220 inbox");
  for await (const line of createInterface({ input: socket })) {
    if (mail && line !== ".") mail.push(line);
    else if (mail) {
      deliver(mail.join("\n"));
      mail = undefined;
      say("250 kept");
    } else if (/^data$/i.test(line)) {
      mail = [];
      say("354 go on");
    } else if (/^quit$/i.test(line)) socket.end("221 bye\r\n");
    else say("250 ok");
  }
}

/** The mail server of one host: it keeps every mail and sends none on. */
export class Inbox {
  private readonly mails: string[] = [];
  private readonly events = new EventEmitter();
  private readonly server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    void receive(socket, (mail) => {
      this.mails.push(mail);
      this.events.emit(NEW_MAIL);
    }).catch(() => socket.destroy());
  });

  /** Opens it on a free port, and returns that port. */
  async open(): Promise<number> {
    this.server.listen(0, "127.0.0.1").unref();
    await once(this.server, "listening");
    return addressPort(this.server);
  }

  close(): void {
    this.server.close();
  }

  /** The first mail that holds `text`, waiting for it if it has not come yet. */
  async mailWith(text: string): Promise<string> {
    const signal = AbortSignal.timeout(MAIL_TIMEOUT_MS);
    const arrivals = on(this.events, NEW_MAIL, { signal });
    for (;;) {
      const mail = this.mails.find((received) => received.includes(text));
      if (mail !== undefined) return mail;
      await arrivals.next();
    }
  }
}
