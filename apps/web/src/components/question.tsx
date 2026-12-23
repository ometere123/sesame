'use client';
/** A question of a group: every card answers once, nobody sees a count before it closes, and then anybody can count again. */
import type { GateInfo, Recount, VoteList } from '@saesame/sdk';
import { useCallback, useEffect, useState } from 'react';
import { Button, Failure, Status } from '@/components/ui';
import { useNow, useTask } from '@/lib/hooks';
import { useRuntime } from '@/lib/runtime';

const plural = (n: number) => `${n} ${n === 1 ? 'vote' : 'votes'}`;

interface Props {
  gate: GateInfo;
  action: { id: `0x${string}`; title: string; choices: string[]; deadline: number; capacity: number; redeemed: number };
  /** Changes whenever the count may have. */
  stamp: number;
  busy: boolean;
  onVote: (choice: number) => void;
}

export function Question({ gate, action, stamp, busy, onVote }: Props) {
  const { secret, withClient } = useRuntime();
  const [choice, setChoice] = useState<number | null>(null);
  const [list, setList] = useState<VoteList | null>(null);
  const [checked, setChecked] = useState(0);
  const [result, setResult] = useState<Recount | null>(null);
  const closed = useNow(1000) > action.deadline * 1000;
  const full = action.redeemed >= action.capacity;

  const load = useTask(
    useCallback(async () => {
      setResult(null);
      setList(await withClient((client) => client.readVotes(gate.gateId, action.id)));
    }, [action.id, gate.gateId, withClient])
  );
  const { run: reload } = load;
  // Read again when a vote of this browser lands, and when the question closes.
  useEffect(() => void reload(), [reload, stamp, closed]);

  const count = useTask(
    useCallback(async () => {
      if (!list) return;
      setChecked(0);
      setResult(await withClient((client) => client.recountVotes(list, setChecked)));
    }, [list, withClient])
  );

  const votes = list?.votes;
  const shown = votes ? list!.choices.map((_, i) => votes.filter((v) => v.choice === i).length) : [];
  return (
    <section className="panel stack" aria-label={action.title}>
      <div className="row row--between">
        <h2 className="h3">{action.title}</h2>
        {closed ? <Status tone="bad">Closed</Status> : full ? <Status tone="bad">Full</Status> : <Status tone="ok">Open</Status>}
      </div>
      <p className="small muted">Each card can answer once, and an answer cannot be changed. {closed ? 'Closed' : 'Closes'} {new Date(action.deadline * 1000).toLocaleString()}</p>
      {!closed && (<><fieldset className="checks">
        <legend>Your answer</legend>
        {action.choices.map((option, i) => (
          <label key={option} className="check">
            <input type="radio" name={action.id} checked={choice === i} onChange={() => setChoice(i)} />
            <span>{option}</span>
          </label>
        ))}
      </fieldset>
      <div className="row">
        <Button variant="primary" busy={busy} disabled={!secret || choice === null || closed || full || gate.paused} onClick={() => onVote(choice!)}>Vote</Button>
        {!secret && <span className="small muted">Make or unlock your card first.</span>}
      </div></>)}
      {list && !votes && <p className="small muted">{plural(list.cast)} on BNB testnet so far. The answers stay sealed until the question closes, then all of them are published here.</p>}
      {list && votes && (
        <div className="stack" aria-label="Result" role="group">
          <h3 className="h3">Result</h3>
          <dl className="kv">
            {list.choices.flatMap((option, i) => [
              <dt key={`${option}-name`}>{option}</dt>,
              <dd key={option}>
                <span className="mono">{shown[i]}</span>
                <div className="meter" aria-hidden="true"><i style={{ width: `${votes.length ? (shown[i]! / votes.length) * 100 : 0}%` }} /></div>
              </dd>
            ])}
          </dl>
          <p className="small muted">{plural(list.cast)} on BNB testnet, {votes.length} published here. Everyone sees the answers, and nobody sees whose they are.</p>
          <div className="row">
            <Button small variant="line" busy={count.busy} onClick={() => void count.run()}>Count again from the chain</Button>
            <span className="small" role="status">
              {count.busy
                ? `${checked} of ${votes.length} checked`
                : result && (result.ok
                  ? `It is right: ${plural(votes.length)}, each found once on BNB testnet, and none missing.`
                  : `Do not trust this count: ${result.wrong.length} not as on BNB testnet, ${result.missing} on BNB testnet without an answer.`)}
            </span>
          </div>
        </div>
      )}
      <Failure error={load.error ?? count.error} />
    </section>
  );
}
