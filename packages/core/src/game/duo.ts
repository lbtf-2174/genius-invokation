// SPDX-License-Identifier: AGPL-3.0-or-later
import { DiceType } from "@gi-tcg/typings";
import { flip } from "@gi-tcg/utils";
import {
  EntryStatus,
  PlungingStatus,
  type PlayerState,
  type GameState,
  type EntityState,
} from "../base/state";
import type { Mutation } from "../base/mutation";
import { elementOfCharacter } from "../utils";

export type Seat = 0 | 1;
export const seats = [0, 1] as const;
export interface Duo {
  readonly seat: Seat;
  readonly last: Seat;
  readonly other: {
    readonly activeCharacterId: number;
    readonly dice: readonly DiceType[];
    readonly legendUsed: boolean;
    readonly plungingStatus: PlungingStatus;
  };
  readonly common: readonly DiceType[];
  readonly owners: Readonly<Partial<Record<number, Seat>>>;
  readonly ended: readonly boolean[];
  readonly payment?: readonly DiceType[];
  readonly tuningShared?: boolean;
}
export interface DuoIO {
  reroll(
    team: Seat,
    seat: Seat,
    dice: readonly DiceType[],
    remaining: number,
  ): Promise<number[]>;
}

export function hand(p: PlayerState, seat?: Seat) {
  const d = p.duo;
  return d ? p.hands.filter((c) => d.owners[c.id] === seat) : p.hands;
}

function subtract<T>(items: readonly T[], removed: readonly T[]) {
  const result = [...items];
  for (const item of removed) {
    const i = result.indexOf(item);
    if (i >= 0) {
      result.splice(i, 1);
    }
  }
  return result;
}

export function personalDice(p: PlayerState) {
  return p.duo ? subtract(p.dice, p.duo.common) : p.dice;
}

// The engine sees the current seat's spending pool and a single attack focus.
// The other seat retains its own resources even when both share one character.
export function focus(p: PlayerState, seat: Seat): PlayerState {
  const d = p.duo!;
  if (d.seat === seat) {
    return p;
  }
  const { activeCharacterId, legendUsed, plungingStatus } = p;
  return {
    ...p,
    ...d.other,
    dice: [...d.other.dice, ...d.common],
    duo: {
      ...d,
      seat,
      other: {
        activeCharacterId,
        legendUsed,
        plungingStatus,
        dice: personalDice(p),
      },
    },
  };
}

export function withTeam(
  state: GameState,
  team: Seat,
  p: PlayerState,
): GameState {
  return {
    ...state,
    players: team === 0 ? [p, state.players[1]] : [state.players[0], p],
  };
}

export function dealDuo(p: PlayerState): PlayerState {
  const pile = [...p.pile];
  const shared = pile.splice(0, 2);
  const owners: Record<number, Seat> = {};
  const hands = [...shared];
  for (const seat of seats) {
    for (let i = 0; i < 4; i++) {
      const at = pile.findIndex((c) => !c.definition.tags.includes("legend"));
      if (at < 0) {
        throw new Error("牌组缺少普通行动牌");
      }
      const [card] = pile.splice(at, 1);
      owners[card.id] = seat;
      hands.push(card);
    }
  }
  return {
    ...p,
    pile,
    hands: hands.map((c) => ({
      ...c,
      entryStatus: EntryStatus.PendingFromDrawn,
    })),
    duo: {
      seat: 0,
      last: 0,
      owners,
      common: [],
      ended: [false, false],
      other: {
        activeCharacterId: 0,
        dice: [],
        legendUsed: false,
        plungingStatus: PlungingStatus.None,
      },
    },
  };
}

export function mulligan(
  p: PlayerState,
  votes: readonly [number[], number[]],
  random = Math.random,
): PlayerState {
  const d = p.duo!;
  const owners = { ...d.owners };
  const pile = [...p.pile];
  const removed = p.hands.filter((c) =>
    owners[c.id] === undefined
      ? votes.every((v) => v.includes(c.id))
      : votes[owners[c.id]!].includes(c.id),
  );
  const blocked = new Set(removed.map((c) => c.definition.id));
  const hands = p.hands.map((c) => {
    if (!removed.includes(c)) {
      return c;
    }
    const seat = owners[c.id];
    const eligible = (card: EntityState) =>
      seat === undefined || !card.definition.tags.includes("legend");
    let i = pile.findIndex((x) => eligible(x) && !blocked.has(x.definition.id));
    if (i < 0) {
      i = pile.findIndex(eligible);
    }
    if (i < 0) {
      throw new Error("无法更换手牌");
    }
    const [next] = pile.splice(i, 1);
    delete owners[c.id];
    if (seat !== undefined) {
      owners[next.id] = seat;
    }
    return { ...next, entryStatus: EntryStatus.PendingFromDrawn };
  });
  for (const c of removed) {
    pile.splice(Math.floor(random() * (pile.length + 1)), 0, {
      ...c,
      entryStatus: EntryStatus.Pending,
    });
  }
  return { ...p, duo: { ...d, owners }, hands, pile };
}

export function seatOrder(first: Seat) {
  return [first, flip(first), first + 2, flip(first) + 2];
}

export function nextSeat(
  first: Seat,
  current: number,
  players: readonly PlayerState[],
) {
  const order = seatOrder(first);
  const at = order.indexOf(current);
  return [...order.slice(at + 1), ...order.slice(0, at + 1)].find(
    (i) => !players[i % 2].duo!.ended[Math.floor(i / 2)],
  );
}

export function neighbors(p: PlayerState, id: number) {
  const live = p.characters.filter((c) => c.variables.alive || c.id === id);
  const at = live.findIndex((c) => c.id === id);
  if (at < 0 || live.length < 2) {
    return [];
  }
  return [
    ...new Set([
      live[(at + 1) % live.length].id,
      live[(at + live.length - 1) % live.length].id,
    ]),
  ];
}

export function fixedPools(
  p: PlayerState,
  groups: readonly { type: DiceType; count: number; active: boolean }[],
  random: () => number,
) {
  const pools: DiceType[][] = [[], []];
  for (const { type, count, active } of groups) {
    const start = count % 2 ? random() % 2 : 0;
    for (let i = 0; i < count; i++) {
      let s = ((start + i) % 2) as Seat;
      if (pools[s].length >= 6) {
        s = flip(s);
      }
      const id = focus(p, s).activeCharacterId;
      if (pools[s].length < 6) {
        pools[s].push(
          active
            ? elementOfCharacter(
                p.characters.find((c) => c.id === id)!.definition,
              )
            : type,
        );
      }
    }
  }
  return pools;
}

// Update ownership alongside immutable mutations, including simulation forks.
export function trackDuo(
  before: GameState,
  after: GameState,
  m: Mutation,
): GameState {
  if (m.type === "switchActive") {
    const p = after.players[m.who],
      d = p.duo!;
    const old = before.players[m.who].activeCharacterId;
    if (
      d.other.activeCharacterId === p.activeCharacterId &&
      p.characters.some((c) => c.id === old && c.variables.alive)
    ) {
      return withTeam(after, m.who, {
        ...p,
        duo: { ...d, other: { ...d.other, activeCharacterId: old } },
      });
    }
  }
  if (m.type === "modifyEntityVar" && m.varName === "alive" && m.value === 1) {
    for (const p of after.players) {
      const d = p.duo!;
      if (
        p.activeCharacterId === d.other.activeCharacterId &&
        p.characters.some((c) => c.id === m.state.id)
      ) {
        if (d.seat === (m.duoReviver ?? 1)) {
          return withTeam(after, p.who, {
            ...p,
            activeCharacterId: m.state.id,
          });
        }
        return withTeam(after, p.who, {
          ...p,
          duo: { ...d, other: { ...d.other, activeCharacterId: m.state.id } },
        });
      }
    }
  }
  if (m.type === "resetDice") {
    const p = after.players[m.who],
      prev = before.players[m.who],
      d = p.duo!;
    if (m.duoCommon) {
      return withTeam(after, m.who, {
        ...p,
        duo: { ...d, common: m.duoCommon },
      });
    }
    const plus = subtract(p.dice, prev.dice),
      minus = subtract(prev.dice, p.dice);
    let common = [...d.common];
    let changed = 0;
    const privateDice = [...personalDice(prev)];
    const payment = [...(m.reason === "consume" ? (d.payment ?? []) : [])];
    for (const die of minus) {
      const selected = payment.indexOf(die);
      const i = privateDice.indexOf(die);
      if (selected >= 0 || i < 0) {
        if (selected >= 0) {
          payment.splice(selected, 1);
        }
        common = subtract(common, [die]);
        changed++;
      } else {
        privateDice.splice(i, 1);
      }
    }
    if (m.reason === "generate") {
      common.push(...plus);
    } else if (m.reason === "elementalTuning") {
      if (d.tuningShared) {
        common.push(...plus);
      }
    } else {
      common.push(...plus.slice(0, changed));
    }
    return withTeam(after, m.who, {
      ...p,
      duo: {
        ...d,
        common,
        payment: m.reason === "consume" ? undefined : d.payment,
        tuningShared: m.reason === "consume" ? changed > 0 : undefined,
      },
    });
  }
  if (
    m.type === "moveEntity" ||
    m.type === "removeEntity" ||
    m.type === "createEntity"
  ) {
    for (const who of seats) {
      const p = after.players[who],
        d = p.duo!;
      if (p.hands === before.players[who].hands) {
        continue;
      }
      const owners = { ...d.owners };
      if (
        m.type !== "createEntity" &&
        m.from.type === "hands" &&
        m.from.who === who
      ) {
        delete owners[m.type === "removeEntity" ? m.oldState.id : m.value.id];
      }
      if (
        m.type === "moveEntity" &&
        m.target.type === "hands" &&
        m.target.who === who &&
        (m.reason === "draw" || m.reason === "switch" || m.reason === "swap")
      ) {
        const seat =
          m.duoOwner === "shared" ? undefined : (m.duoOwner ?? d.seat);
        if (seat !== undefined) {
          owners[m.value.id] = seat;
        }
      }
      after = withTeam(after, who, { ...p, duo: { ...d, owners } });
    }
  }
  return after;
}
