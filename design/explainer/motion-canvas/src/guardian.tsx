import {Circle, Line, Node, Rect, Txt, makeScene2D} from '@motion-canvas/2d';
import {all, createRef, easeInOutCubic, waitFor} from '@motion-canvas/core';

// Inputs terminate at the Guardian. Only its bounded result reaches the adapter.
// Signed receipts and telemetry are deliberately absent from the command path.
const INK = '#11130f';
const PAPER = '#e9ece6';
const LIME = '#c9ff57';
const MUTED = '#8e9589';
const FONT = 'Arial';

export default makeScene2D(function* (view) {
  view.fill(INK);
  const title = createRef<Txt>();
  const graph = createRef<Node>();
  const guardian = createRef<Rect>();
  const request = createRef<Rect>();
  const adapter = createRef<Rect>();
  const policy = createRef<Rect>();
  const state = createRef<Rect>();
  const evidence = createRef<Rect>();
  const feeds = createRef<Node>();
  const requestDot = createRef<Circle>();
  const policyDot = createRef<Circle>();
  const stateDot = createRef<Circle>();
  const evidenceDot = createRef<Circle>();
  const result = createRef<Rect>();
  const resultLabel = createRef<Txt>();
  const adapterPulse = createRef<Rect>();

  view.add(<>
    <Txt ref={title} text="The decision stays local" x={-835} y={-425}
      offset={[-1, 0]} fontFamily={FONT} fontSize={62} fontWeight={500}
      fill={PAPER} opacity={0} />
    <Node ref={graph} opacity={0}>
      <Txt text="LOCAL EVALUATION" x={-330} y={-322} fill={MUTED}
        fontFamily={FONT} fontSize={23} letterSpacing={3} />
      <Txt text="PLATFORM RESPONSE" x={665} y={-322} fill={MUTED}
        fontFamily={FONT} fontSize={23} letterSpacing={3} />
      <Line points={[[430, -275], [430, 340]]} stroke={MUTED} lineWidth={2}
        lineDash={[7, 9]} opacity={0.55} />
      <Txt text="Adapter boundary" x={430} y={385} fill={MUTED}
        fontFamily={FONT} fontSize={22} />
      <Node ref={feeds} opacity={0}>
        <Line points={[[-650,-155],[-650,-80],[-310,-80],[-310,68]]}
          stroke={PAPER} lineWidth={2} opacity={0.35} />
        <Line points={[[-180,-155],[-180,68]]} stroke={PAPER}
          lineWidth={2} opacity={0.35} />
        <Line points={[[260,-155],[260,-80],[-50,-80],[-50,68]]}
          stroke={PAPER} lineWidth={2} opacity={0.35} />
      </Node>
      <Line points={[[-610,150],[-360,150]]} stroke={PAPER} lineWidth={2}
        opacity={0.35} />
      <Line points={[[0,150],[505,150]]} stroke={LIME} lineWidth={2}
        opacity={0.55} endArrow arrowSize={11} />
      <Rect ref={policy} x={-650} y={-205} width={310} height={100}
        radius={13} stroke={PAPER} lineWidth={1.5} fill={INK} opacity={0}>
        <Txt text="Verified policy" fill={PAPER} fontFamily={FONT} fontSize={31} />
      </Rect>
      <Rect ref={state} x={-180} y={-205} width={300} height={100}
        radius={13} stroke={PAPER} lineWidth={1.5} fill={INK} opacity={0}>
        <Txt text="Platform state" fill={PAPER} fontFamily={FONT} fontSize={31} />
      </Rect>
      <Rect ref={evidence} x={260} y={-205} width={280} height={100}
        radius={13} stroke={PAPER} lineWidth={1.5} fill={INK} opacity={0}>
        <Txt text="Fresh evidence" fill={PAPER} fontFamily={FONT} fontSize={31} />
      </Rect>
      <Rect ref={request} x={-730} y={150} width={240} height={114}
        radius={16} stroke={PAPER} lineWidth={1.5} fill={INK} opacity={0}>
        <Txt text="Request" fill={PAPER} fontFamily={FONT} fontSize={35} />
      </Rect>
      <Rect ref={guardian} x={-180} y={150} width={360} height={164}
        radius={20} stroke={LIME} lineWidth={2.5} fill={INK} opacity={0}>
        <Txt text="Local Guardian" fill={PAPER} fontFamily={FONT} fontSize={39} />
      </Rect>
      <Rect ref={adapter} x={665} y={150} width={320} height={164}
        radius={20} stroke={PAPER} lineWidth={1.5} fill={INK} opacity={0}>
        <Txt text="Platform adapter" fill={PAPER} fontFamily={FONT} fontSize={35} />
      </Rect>
      <Rect ref={adapterPulse} x={665} y={150} width={320} height={164}
        radius={20} stroke={LIME} lineWidth={2.5} opacity={0} />
      <Txt ref={resultLabel} text="Bounded result" x={250} y={105}
        fill={LIME} fontFamily={FONT} fontSize={29} opacity={0} />
      <Circle ref={policyDot} x={-650} y={-155} size={10} fill={PAPER} opacity={0} />
      <Circle ref={stateDot} x={-180} y={-155} size={10} fill={PAPER} opacity={0} />
      <Circle ref={evidenceDot} x={260} y={-155} size={10} fill={PAPER} opacity={0} />
      <Circle ref={requestDot} x={-610} y={150} size={12} fill={LIME} opacity={0} />
      <Rect ref={result} x={10} y={150} width={32} height={16}
        radius={4} fill={LIME} opacity={0} />
    </Node>
  </>);

  yield* all(title().opacity(1, 0.7), graph().opacity(1, 0.9)); // 0.0–0.9
  yield* all(guardian().opacity(1, 0.45), adapter().opacity(1, 0.45),
    request().opacity(1, 0.45)); // 0.9–1.35
  yield* all(policy().opacity(1, 0.55), state().opacity(1, 0.55),
    evidence().opacity(1, 0.55), feeds().opacity(1, 0.55)); // 1.35–1.9
  yield* all(policyDot().opacity(1, 0.2), stateDot().opacity(1, 0.2),
    evidenceDot().opacity(1, 0.2)); // 1.9–2.1
  yield* all(
    policyDot().position([-650, -80], 0.45, easeInOutCubic),
    evidenceDot().position([260, -80], 0.45, easeInOutCubic),
    stateDot().position([-180, 68], 1.8, easeInOutCubic),
    (function* () {
      yield* waitFor(0.45);
      yield* policyDot().position([-310, -80], 0.9, easeInOutCubic);
      yield* policyDot().position([-310, 68], 0.45, easeInOutCubic);
    })(),
    (function* () {
      yield* waitFor(0.45);
      yield* evidenceDot().position([-50, -80], 0.9, easeInOutCubic);
      yield* evidenceDot().position([-50, 68], 0.45, easeInOutCubic);
    })(),
  ); // 2.1–3.9
  yield* all(policyDot().opacity(0, 0.2), stateDot().opacity(0, 0.2),
    evidenceDot().opacity(0, 0.2), requestDot().opacity(1, 0.2)); // 3.9–4.1
  yield* requestDot().position([-360, 150], 0.85, easeInOutCubic); // 4.1–4.95
  yield* all(requestDot().opacity(0, 0.2), guardian().lineWidth(5, 0.4)); // 4.95–5.35
  yield* guardian().lineWidth(2.5, 0.4); // 5.35–5.75
  yield* all(result().opacity(1, 0.25), resultLabel().opacity(1, 0.25)); // 5.75–6.0
  yield* result().position([505, 150], 1.85, easeInOutCubic); // 6.0–7.85
  yield* all(result().opacity(0, 0.25), adapterPulse().opacity(1, 0.25)); // 7.85–8.1
  yield* adapterPulse().opacity(0, 0.5); // 8.1–8.6
  yield* waitFor(3.4); // 8.6–12.0, final architecture remains visible for the cut
});
