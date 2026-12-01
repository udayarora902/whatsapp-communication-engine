import { io } from 'socket.io-client';
import { BASE_URL, check } from '../lib/http.mjs';
import { step } from '../lib/report.mjs';
import { waitFor } from '../lib/wait.mjs';
import { customerWrites } from '../lib/whatsapp.mjs';

// A phone no other chapter uses, so later chapters keep their own conversations to themselves.
const ASHA = '+919900000105';
const REALTIME_TIMEOUT_MS = 10_000;

// Connects to the /inbox namespace and buffers every event from the first moment, so an event that
// arrives before a step starts waiting for it is still seen. Resolves once the server accepted the
// handshake and rejects with the server's reason when it refused it.
function connect(auth) {
  const socket = io(`${BASE_URL}/inbox`, {
    auth,
    transports: ['websocket'],
    reconnection: false,
    timeout: REALTIME_TIMEOUT_MS,
  });
  const events = [];
  socket.onAny((name, payload) => events.push({ name, payload }));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('socket handshake timed out'));
    }, REALTIME_TIMEOUT_MS);
    socket.once('connected', () => {
      clearTimeout(timer);
      resolve({ socket, events });
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      socket.close();
      reject(error);
    });
  });
}

function nextEvent(client, name, predicate, label) {
  return waitFor(
    label,
    async () => client.events.find((e) => e.name === name && predicate(e.payload))?.payload,
    { timeoutMs: REALTIME_TIMEOUT_MS, intervalMs: 50 },
  );
}

// Realtime inbox over Socket.IO. Inbound messages are processed by the worker, which publishes the
// socket events to Redis; the API process relays them to sockets. Seeing them here proves delivery
// across processes, not just inside one.
export async function realtime(state) {
  let client;
  try {
    await step('the agent connects to the /inbox socket namespace', async () => {
      client = await connect({ token: state.agent.token, organizationId: state.orgId });
      check(client.socket.connected, 'socket is not connected');
    });

    await step('an inbound message arrives as message.created and conversation.updated within 10 s', async () => {
      const text = `Is my order shipped? (${state.runId})`;
      await customerWrites(state, ASHA, text, 'Asha');
      const message = await nextEvent(client, 'message.created', (m) => m?.body === text, 'message.created on the socket');
      check(message.direction === 'INBOUND' && message.conversationId, 'unexpected message payload', message);
      const conversation = await nextEvent(
        client,
        'conversation.updated',
        (c) => c?.id === message.conversationId,
        'conversation.updated on the socket',
      );
      check(conversation.contact?.phoneE164 === ASHA || conversation.contactId, 'conversation payload has no contact', conversation);
    });

    await step('a socket with an invalid token is rejected', async () => {
      let refused;
      try {
        const intruder = await connect({ token: 'not-a-valid-token', organizationId: state.orgId });
        intruder.socket.close();
      } catch (error) {
        refused = error;
      }
      check(refused?.message === 'UNAUTHORIZED', `expected UNAUTHORIZED, got ${refused?.message ?? 'a connection'}`);
    });
  } finally {
    client?.socket.close();
  }
}
