'use client';
import type { DoorCode, IssuerClient } from '@saesame/sdk';
import { useCallback, useEffect, useState } from 'react';
import { useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';
import { dateAndTime, people } from '@/lib/text';
import { CopyField, useIssuerData } from './issuer';
import { Button, ConfirmButton, Failure, Notice, Status } from './ui';

/** An organiser connects one Telegram group to theirs, sees what the bot lacks, or disconnects it. */
export function TelegramGroup({ gateId }: { gateId: `0x${string}` }) {
  const { withIssuer } = useRuntime();
  const read = useCallback((issuer: IssuerClient) => issuer.getDoor(gateId), [gateId]);
  const { data, reload, busy, view } = useIssuerData(read);
  const [code, setCode] = useState<DoorCode | null>(null);
  const connect = useTask(async () => setCode(await withIssuer((i) => i.connectDoor(gateId))));
  const remove = useTask(async () => {
    await withIssuer((i) => i.removeDoor(gateId));
    await reload();
  });
  useEffect(() => {
    if (data?.connected) setCode(null);
  }, [data?.connected]);
  if (data && !data.available) return null;
  return (
    <>
      <h2 className="subhead">Telegram group</h2>
      <div className="panel stack" data-telegram={data?.connected ? 'connected' : 'none'}>
        {view}
        {!data && busy && <p className="muted">Asking…</p>}
        {data?.connected && (
          <>
            <div className="row row--between">
              <h3 className="h3">{data.title || 'Connected'}</h3>
              <Status tone={data.unreachable ? 'warn' : data.missing?.length || data.public ? 'bad' : 'ok'}>{data.unreachable ? 'Telegram did not answer' : data.missing?.length || data.public ? 'Needs your attention' : 'Working'}</Status>
            </div>
            {Boolean(data.missing?.length) && <Notice tone="warn" title="The bot cannot do its work">In Telegram, please {data.missing!.join(' and ')}. Until then it lets nobody in and removes nobody.</Notice>}
            {data.public && <Notice tone="warn" title="This Telegram group is public">Anybody can join it without a pass. Make it private in Telegram.</Notice>}
            <p className="small muted">The bot has let in {people(data.joined ?? 0)}. When a month is over it reminds them, waits seven days and then removes those who did not renew. It never removes administrators or people somebody else added.</p>
            <div className="row">
              <Button small variant="line" busy={busy} onClick={() => void reload()}>Check again</Button>
              <ConfirmButton label="Disconnect" variant="danger" busy={remove.busy} consequence="The bot lets nobody else in and forgets every account. Nobody is removed from the Telegram group." onConfirm={() => void remove.run()} />
            </div>
            <Failure error={remove.error} />
          </>
        )}
        {data && !data.connected && (
          <>
            <p className="small">Members can join a private Telegram group after showing, without saying who they are, that they belong here. A bot lets them in and removes those who do not renew each month.</p>
            <ul className="list small muted">
              <li>You and everybody in the Telegram group see the accounts that join. In a small group you may guess which member joined from the time.</li>
              <li>Somebody you remove here can stay in the Telegram group until the next monthly check.</li>
              <li>Telegram does not use Nym. As an administrator the bot is sent the messages written in the group; it reads its own commands only and stores nothing else.</li>
            </ul>
            {code ? (
              <>
                <p className="small"><strong>1.</strong> Add the bot to your Telegram group with this link. It asks for two rights: to invite people and to ban them. If the group is connected by that, you are done.</p>
                <div className="row"><a className="btn btn--small btn--primary" href={code.addUrl} target="_blank" rel="noreferrer noopener">Add @{code.bot} to a group</a></div>
                <p className="small"><strong>2.</strong> If the bot is in the group already, post this line there as an administrator:</p>
                <CopyField label="Line to post" value={code.command} />
                <p className="small muted">It connects one Telegram group, once, until {dateAndTime(code.expiresAt)}.</p>
                <div className="row"><Button small variant="line" busy={busy} onClick={() => void reload()}>See whether it is connected</Button></div>
              </>
            ) : (
              <div className="row"><Button small variant="primary" busy={connect.busy} onClick={() => void connect.run()}>Connect a Telegram group</Button></div>
            )}
            <Failure error={connect.error} />
          </>
        )}
      </div>
    </>
  );
}

/** The owner tells Telegram where to send the bot's messages. */
export function TelegramBot() {
  const { withIssuer } = useRuntime();
  const { data, reload, busy, view } = useIssuerData(useCallback((issuer: IssuerClient) => issuer.getTelegram(), []));
  const listen = useTask(async () => {
    await withIssuer((i) => i.registerTelegram());
    await reload();
  });
  return (
    <div className="panel stack">
      <div className="row row--between">
        <h2 className="h3">Telegram</h2>
        {data && <Status tone={!data.configured ? 'idle' : data.listening ? 'ok' : 'warn'}>{!data.configured ? 'Off' : data.listening ? 'Working' : 'Not listening yet'}</Status>}
      </div>
      {view}
      {data && !data.configured && <p className="small muted">Organisers can let members into Telegram groups once the service has a bot. It needs the secret <code>TELEGRAM_BOT_TOKEN</code> and the setting <code>TELEGRAM_DOOR</code>. Everything else works without it.</p>}
      {data?.configured && (
        <>
          <p className="small muted">The bot is @{data.bot}. {data.listening ? 'Telegram sends its messages to this service.' : 'Telegram does not send its messages here yet.'}{data.pending ? ` ${data.pending} are waiting.` : ''}{data.lastErrorAt ? ` The last delivery that failed was on ${dateAndTime(data.lastErrorAt)}.` : ''}</p>
          <div className="row">
            <Button small variant={data.listening ? 'line' : 'primary'} busy={listen.busy} onClick={() => void listen.run()}>{data.listening ? 'Set it up again' : 'Start listening'}</Button>
            <Button small variant="line" busy={busy} onClick={() => void reload()}>Check</Button>
          </div>
        </>
      )}
      <Failure error={listen.error} />
    </div>
  );
}
