import {
	DB_READY,
	MANAGER_ID,
	RECIPIENT_ID,
	createWishlistFixture,
	removeFixtureRows,
	seedFixtureUsers,
} from '$lib/server/operations/operations.db.test-setup.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ChatAvailabilityModule from './chat_availability.js';
import type * as ChatConfigModule from './chat_config.js';
import type * as ChatRunnerJobsModule from './chat_runner_jobs.js';
import type * as OperationalFailuresModule from '$lib/observability/operational_failures.js';

const chatSwitches = vi.hoisted(() => ({
	runner: true,
	secret: 'runner-secret' as string | null,
}));

vi.mock('./chat_config.js', async (importOriginal) => ({
	...(await importOriginal<typeof ChatConfigModule>()),
	isChatAllowedFor: vi.fn(() => true),
	isChatKillSwitchOn: vi.fn(() => false),
	isChatRunnerUser: vi.fn(() => chatSwitches.runner),
	chatRunnerSecret: vi.fn(() => chatSwitches.secret),
}));

// The daily caps count every user's messages, which chat.db.test.ts fills in parallel; the caps
// are tested there.
vi.mock('./chat_availability.js', async (importOriginal) => ({
	...(await importOriginal<typeof ChatAvailabilityModule>()),
	chatAvailability: vi.fn(() => Promise.resolve('available')),
}));

// Wrapped, so a test can fail one claim while later claims query the database.
vi.mock('./chat_runner_jobs.js', async (importOriginal) => {
	const original = await importOriginal<typeof ChatRunnerJobsModule>();
	return { ...original, claimChatRunnerJob: vi.fn(original.claimChatRunnerJob) };
});

vi.mock('$lib/observability/operational_failures.js', async (importOriginal) => {
	const original = await importOriginal<typeof OperationalFailuresModule>();
	return { ...original, reportOperationalFailure: vi.fn(original.reportOperationalFailure) };
});

import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import { reportOperationalFailure } from '$lib/observability/operational_failures.js';
import { runAfterResponse } from '$lib/server/background.js';
import {
	failedDatabaseQuery,
	postgresConnectionError,
} from '$lib/server/db/connection_errors.test-setup.js';
import { getDb } from '$lib/server/db/index.js';
import { chatMessage, chatRunnerJob } from '$lib/server/db/chat.schema.js';
import { changeProposal } from '$lib/server/db/change_proposal.schema.js';
import { gift } from '$lib/server/db/gift.schema.js';
import { SERVER_ERROR } from '$lib/modules/errors/server_error_codes.js';
import {
	acceptEveryReadyRow,
	applyChangeProposalRows,
	discardChangeProposal,
} from '$lib/server/agent_access/change_proposals.js';
import { OPERATION_CHANNEL } from '$lib/server/operations/actor.js';
import { CHANGE_PROPOSAL_STATE } from '$lib/modules/change_proposals/types.js';
import {
	CHAT_STREAM_EVENT,
	CHAT_TOOL_STATUS,
	CHAT_TOOL_SUMMARY,
	CHAT_TURN_ERROR,
	CHAT_TURN_KIND,
	type ChatRelayEvent,
	type ChatSessionView,
	type ChatTurnRequest,
} from '$lib/modules/chat/types.js';
import { handleChatTurnContinuation, handleChatTurnRequest } from './chat_endpoint.js';
import {
	handleChatRunnerClaim,
	handleChatRunnerEvents,
	handleChatRunnerMcp,
} from './chat_runner_api.js';
import {
	CHAT_RUNNER_JOB_STATUS,
	claimChatRunnerJob,
	createChatRunnerJob,
	stopChatRunnerTurn,
} from './chat_runner_jobs.js';
import { activeChatTurnUrl } from './chat_runner_turn.js';
import { CHAT_BLOCK, CHAT_ROLE } from './chat_model.js';
import { readChatContext } from './chat_prompt.js';
import { readChatSessionView } from './chat_session_view.js';
import { createChatSession, setChatFastForward } from './chat_store.js';
import { createFakeProvider } from './fake_provider.js';
import { CHAT_RUNNER_LIMITS, chatDayStart, type ChatRunnerLimits } from './limits.js';

const MANAGER = { id: MANAGER_ID, name: 'Manager', email: 'manager@example.com' };
const ORIGIN = 'https://prejemesi.cz';

/** A short relay window, so a turn's stream answers within a test. */
const TEST_LIMITS: ChatRunnerLimits = {
	...CHAT_RUNNER_LIMITS,
	relayWindowMs: 60,
	relayPollIntervalMs: 15,
};

const CHAT_RUNNER_TEST_DAY_OFFSET_MS = 2 * 24 * 60 * 60 * 1000;

const createdSessionIds: string[] = [];

async function newChat(userId = MANAGER_ID) {
	const wishlist = await createWishlistFixture();
	const session = await createChatSession(userId, wishlist.id);
	createdSessionIds.push(session.id);
	return { wishlist, session };
}

function postTurn(sessionId: string, request: ChatTurnRequest): Promise<Response> {
	return handleChatTurnRequest(
		{
			request: new Request(`${ORIGIN}/chat/${sessionId}/turns`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(request),
			}),
			params: { sessionId },
			locals: { user: MANAGER },
		},
		createFakeProvider,
		TEST_LIMITS,
	);
}

function continueTurn(url: string, user: { id: string } | null = MANAGER): Promise<Response> {
	const parsed = new URL(url, ORIGIN);
	const [, , sessionId, , jobId] = parsed.pathname.split('/');
	return handleChatTurnContinuation(
		{ url: parsed, params: { sessionId, jobId }, locals: { user: user ?? undefined } },
		TEST_LIMITS,
	);
}

async function streamedEvents(response: Response): Promise<ChatRelayEvent[]> {
	expect(response.headers.get('content-type')).toContain('text/event-stream');
	const text = await response.text();
	return text
		.split('\n\n')
		.filter((chunk) => chunk.startsWith('data: '))
		.map((chunk) => JSON.parse(chunk.slice('data: '.length)) as ChatRelayEvent);
}

function runnerRequest(
	path: string,
	authorization: string | null,
	body?: unknown,
	signal?: AbortSignal,
) {
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	if (authorization !== null) {
		headers.authorization = authorization;
	}
	return new Request(`${ORIGIN}${path}`, {
		method: 'POST',
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
		signal,
	});
}

function claim(
	authorization: string | null = `Bearer ${chatSwitches.secret ?? ''}`,
	signal?: AbortSignal,
) {
	return handleChatRunnerClaim(
		{
			request: runnerRequest('/chat-runner/claim', authorization, undefined, signal),
			url: new URL(`${ORIGIN}/chat-runner/claim`),
			params: {},
		},
		TEST_LIMITS,
	);
}

interface ClaimedJob {
	id: string;
	token: string;
	model: string;
	effort: string;
	systemPrompt: string;
	prompt: string;
	reportsToolOutcomes: boolean;
	mcpUrl: string;
}

async function claimJob(): Promise<ClaimedJob> {
	const response = await claim();
	expect(response.status).toBe(200);
	return (await response.json()) as ClaimedJob;
}

let lastReportSequence = 0;

/** A runner report; numbered after every earlier one unless the body names its sequence. */
function reportEvents(jobId: string, token: string, body: object): Promise<Response> {
	const path = `/chat-runner/jobs/${jobId}/events`;
	lastReportSequence += 1;
	return handleChatRunnerEvents({
		request: runnerRequest(path, `Bearer ${token}`, { sequence: lastReportSequence, ...body }),
		url: new URL(`${ORIGIN}${path}`),
		params: { jobId },
	});
}

let mcpRequestId = 0;

async function callMcp(jobId: string, token: string | null, method: string, params: unknown) {
	mcpRequestId += 1;
	const path = `/chat-runner/jobs/${jobId}/mcp`;
	return handleChatRunnerMcp({
		request: runnerRequest(path, token === null ? null : `Bearer ${token}`, {
			jsonrpc: '2.0',
			id: mcpRequestId,
			method,
			params,
		}),
		url: new URL(`${ORIGIN}${path}`),
		params: { jobId },
	});
}

async function createJobForChat(sessionId: string, createdAt = new Date()) {
	const job = await createChatRunnerJob(
		{ sessionId, model: 'opus', effort: 'medium', systemPrompt: 'system', prompt: 'prompt' },
		createdAt,
	);
	if (job === null) {
		throw new Error('The job was not created');
	}
	return job;
}

/** Long enough for a relay whose browser left to notice it and end. */
function relayWindowsPass() {
	return new Promise((resolve) => setTimeout(resolve, TEST_LIMITS.relayWindowMs * 2));
}

async function readJob(jobId: string) {
	const [job] = await getDb().select().from(chatRunnerJob).where(eq(chatRunnerJob.id, jobId));
	if (job === undefined) {
		throw new Error(`No job ${jobId}`);
	}
	return job;
}

async function sessionJobs(sessionId: string) {
	return getDb()
		.select()
		.from(chatRunnerJob)
		.where(eq(chatRunnerJob.sessionId, sessionId))
		.orderBy(asc(chatRunnerJob.createdAt));
}

async function storedMessages(sessionId: string) {
	return getDb()
		.select()
		.from(chatMessage)
		.where(eq(chatMessage.sessionId, sessionId))
		.orderBy(asc(chatMessage.sequence));
}

/** A runner turn, posted and claimed, with its relay's first window read. */
async function startClaimedTurn(text = 'Přidejte kolo') {
	const { wishlist, session } = await newChat();
	await streamedEvents(await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text }));
	const job = await claimJob();
	return { wishlist, session, job };
}

describe.skipIf(!DB_READY)('chat runner turns', () => {
	beforeAll(seedFixtureUsers);
	afterAll(removeFixtureRows);
	beforeEach(() => {
		chatSwitches.runner = true;
		chatSwitches.secret = 'runner-secret';
		// The shared database setup drops background work, but a model provider's turn runs as one.
		vi.mocked(runAfterResponse).mockImplementation((task) => void task());
		// chat.db.test.ts counts every user's messages since today's start in parallel; these
		// turns store theirs on an earlier day so they do not move that count. Only Date is
		// faked, so polling windows still elapse.
		vi.useFakeTimers({
			toFake: ['Date'],
			now: Date.now() - CHAT_RUNNER_TEST_DAY_OFFSET_MS,
			shouldAdvanceTime: true,
		});
	});
	// Each test leaves no job waiting, so the next claim takes that test's own job.
	afterEach(async () => {
		vi.useRealTimers();
		vi.mocked(claimChatRunnerJob).mockReset();
		vi.mocked(reportOperationalFailure).mockReset();
		if (createdSessionIds.length > 0) {
			const storedSinceToday = await getDb()
				.select({ id: chatMessage.id })
				.from(chatMessage)
				.where(
					and(
						inArray(chatMessage.sessionId, createdSessionIds),
						gte(chatMessage.createdAt, chatDayStart(new Date())),
					),
				);
			expect(storedSinceToday, 'messages stored before today’s cap day').toEqual([]);
			await getDb()
				.update(chatRunnerJob)
				.set({ status: CHAT_RUNNER_JOB_STATUS.cancelled })
				.where(
					and(
						inArray(chatRunnerJob.sessionId, createdSessionIds),
						inArray(chatRunnerJob.status, [
							CHAT_RUNNER_JOB_STATUS.pending,
							CHAT_RUNNER_JOB_STATUS.running,
						]),
					),
				);
		}
	});

	it('stores the message, queues a job for the runner and hands the stream on', async () => {
		const { wishlist, session } = await newChat();

		const events = await streamedEvents(
			await postTurn(session.id, {
				kind: CHAT_TURN_KIND.message,
				text: 'Přidejte kolo',
				model: 'sonnet',
				effort: 'high',
			}),
		);

		const [job, ...others] = await sessionJobs(session.id);
		expect(others).toEqual([]);
		expect(job).toMatchObject({
			status: CHAT_RUNNER_JOB_STATUS.pending,
			model: 'sonnet',
			effort: 'high',
		});
		expect(job?.prompt).toContain('Přidejte kolo');
		expect(readChatContext(job?.systemPrompt ?? '')).toMatchObject({
			wishlistId: wishlist.id,
			userName: MANAGER.name,
		});
		expect(events).toEqual([
			{
				type: CHAT_STREAM_EVENT.continue,
				url: `/chat/${session.id}/turns/${job?.id ?? ''}?cursor=0`,
			},
		]);
		const messages = await storedMessages(session.id);
		expect(messages.map((message) => [message.role, message.content])).toEqual([
			[CHAT_ROLE.user, [{ type: CHAT_BLOCK.text, text: 'Přidejte kolo' }]],
		]);
	});

	it('asks Claude Code for Opus at medium effort unless the turn names them', async () => {
		const { session } = await newChat();

		await streamedEvents(
			await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Ahoj' }),
		);

		const [job] = await sessionJobs(session.id);
		expect(job).toMatchObject({ model: 'opus', effort: 'medium' });
	});

	it('refuses a second turn while the runner still has one of the chat', async () => {
		const { session } = await newChat();
		await streamedEvents(
			await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Ahoj' }),
		);

		const second = await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Haló' });

		expect(second.status).toBe(409);
		expect(await sessionJobs(session.id)).toHaveLength(1);
		expect((await storedMessages(session.id)).map((message) => message.role)).toEqual([
			CHAT_ROLE.user,
		]);
	});

	it('accepts a new turn once the runner finished the previous one', async () => {
		const { session, job } = await startClaimedTurn('Ahoj');
		await reportEvents(job.id, job.token, { status: 'done' });

		const next = await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Haló' });

		expect(next.status).toBe(200);
		await streamedEvents(next);
		expect((await sessionJobs(session.id)).map((stored) => stored.status)).toEqual([
			CHAT_RUNNER_JOB_STATUS.done,
			CHAT_RUNNER_JOB_STATUS.pending,
		]);
	});

	it('accepts a new turn once the unclaimed previous one found the runner offline', async () => {
		const { session } = await newChat();
		const stale = await createJobForChat(
			session.id,
			new Date(Date.now() - CHAT_RUNNER_LIMITS.runnerOfflineMs - 1000),
		);

		const next = await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Haló' });

		expect(next.status).toBe(200);
		await streamedEvents(next);
		expect(await readJob(stale.id)).toMatchObject({
			status: CHAT_RUNNER_JOB_STATUS.failed,
			error: CHAT_TURN_ERROR.runnerOffline,
		});
		expect(await sessionJobs(session.id)).toHaveLength(2);
	});

	it('answers a model provider turn as before for users outside the runner list', async () => {
		chatSwitches.runner = false;
		const { session } = await newChat();

		const events = await streamedEvents(
			await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Přidejte kolo' }),
		);

		expect(events.at(-1)).toEqual({ type: CHAT_STREAM_EVENT.done });
		expect(events.map((event) => event.type)).toContain(CHAT_STREAM_EVENT.proposal);
		expect(await sessionJobs(session.id)).toEqual([]);
	});

	it('hands a job to the runner holding the secret, once', async () => {
		const { session } = await newChat();
		await streamedEvents(
			await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Ahoj' }),
		);
		const [queued] = await sessionJobs(session.id);

		expect((await claim(null)).status).toBe(401);
		expect((await claim('Bearer wrong-secret')).status).toBe(401);
		const claimed = await claimJob();
		const again = await claim();

		expect(claimed).toMatchObject({
			id: queued?.id,
			model: 'opus',
			effort: 'medium',
			systemPrompt: queued?.systemPrompt,
			prompt: queued?.prompt,
			reportsToolOutcomes: true,
			mcpUrl: `${ORIGIN}/chat-runner/jobs/${queued?.id ?? ''}/mcp`,
		});
		expect(claimed.token).toEqual(expect.any(String));
		expect(again.status).toBe(204);
		const job = await readJob(claimed.id);
		expect(job.status).toBe(CHAT_RUNNER_JOB_STATUS.running);
		expect(job.tokenHash).not.toBeNull();
		expect(job.tokenHash).not.toBe(claimed.token);
	});

	it('hands one job to only one of two runners claiming at once', async () => {
		const { session } = await newChat();
		const queued = await createJobForChat(session.id);

		const responses = await Promise.all([claim(), claim()]);

		expect(
			responses.map((response) => response.status).sort((left, right) => left - right),
		).toEqual([200, 204]);
		const claimed = responses.find((response) => response.status === 200);
		expect(await claimed?.json()).toMatchObject({ id: queued.id });
	});

	it('hands out the oldest waiting job first', async () => {
		const older = await createJobForChat(
			(await newChat()).session.id,
			new Date(Date.now() - 2000),
		);
		const newer = await createJobForChat(
			(await newChat()).session.id,
			new Date(Date.now() - 1000),
		);

		expect((await claimJob()).id).toBe(older.id);
		expect((await claimJob()).id).toBe(newer.id);
	});

	it('does not hand out a job that already told its user the runner is offline', async () => {
		const { session } = await newChat();
		const stale = await createJobForChat(
			session.id,
			new Date(Date.now() - CHAT_RUNNER_LIMITS.runnerOfflineMs - 1000),
		);

		expect((await claim()).status).toBe(204);
		expect((await readJob(stale.id)).status).toBe(CHAT_RUNNER_JOB_STATUS.pending);
	});

	it('answers at once that no job waits, after one look at the database', async () => {
		expect((await claim()).status).toBe(204);
		expect(claimChatRunnerJob).toHaveBeenCalledOnce();
	});

	it('hands a waiting job to the runner in one claim', async () => {
		const queued = await createJobForChat((await newChat()).session.id);

		expect((await claimJob()).id).toBe(queued.id);
		expect(claimChatRunnerJob).toHaveBeenCalledOnce();
	});

	it('gives no job to a runner that hung up before its claim was answered', async () => {
		const queued = await createJobForChat((await newChat()).session.id);
		const hungUp = new AbortController();
		hungUp.abort();

		expect((await claim(undefined, hungUp.signal)).status).toBe(204);
		expect((await readJob(queued.id)).status).toBe(CHAT_RUNNER_JOB_STATUS.pending);
		expect((await claimJob()).id).toBe(queued.id);
	});

	it('answers that no job waits when the database connection closed, and hands the job to the next claim', async () => {
		const queued = await createJobForChat((await newChat()).session.id);
		vi.mocked(reportOperationalFailure).mockImplementation(() => undefined);
		vi.mocked(claimChatRunnerJob).mockRejectedValueOnce(
			failedDatabaseQuery(postgresConnectionError('CONNECTION_CLOSED')),
		);

		expect((await claim()).status).toBe(204);
		expect(reportOperationalFailure).toHaveBeenCalledOnce();
		expect(reportOperationalFailure).toHaveBeenCalledWith(
			'database',
			'chat_runner_claim_connection_closed',
			'warning',
		);
		expect((await claimJob()).id).toBe(queued.id);
	});

	it.each([
		[
			'a statement timeout',
			Object.assign(new Error('canceling statement due to statement timeout'), {
				code: '57014',
			}),
		],
		['a connection that never opened', postgresConnectionError('CONNECT_TIMEOUT')],
	])('fails the claim on %s', async (_description, cause) => {
		const failure = failedDatabaseQuery(cause);
		vi.mocked(claimChatRunnerJob).mockRejectedValueOnce(failure);

		await expect(claim()).rejects.toBe(failure);
		expect(reportOperationalFailure).not.toHaveBeenCalled();
	});

	it('hides every runner endpoint while no runner secret is configured', async () => {
		const { job } = await startClaimedTurn();
		chatSwitches.secret = null;

		expect((await claim('Bearer runner-secret')).status).toBe(404);
		expect((await reportEvents(job.id, job.token, { events: [] })).status).toBe(404);
		expect((await callMcp(job.id, job.token, 'tools/list', {})).status).toBe(404);
	});

	it('relays reported events, keeps the text in the chat and ends the turn', async () => {
		const { session, job } = await startClaimedTurn('Najděte kolo');

		const reported = await reportEvents(job.id, job.token, {
			events: [
				{ type: CHAT_STREAM_EVENT.tool, name: 'web_search', query: 'dětské kolo' },
				{ type: CHAT_STREAM_EVENT.text, text: 'Našel jsem kolo.' },
			],
		});
		const finished = await reportEvents(job.id, job.token, { status: 'done' });

		expect(await reported.json()).toEqual({ cancelled: false });
		expect(await finished.json()).toEqual({ cancelled: false });
		const stored = await readJob(job.id);
		expect(stored).toMatchObject({ status: CHAT_RUNNER_JOB_STATUS.done, tokenHash: null });
		expect(stored.finishedAt).not.toBeNull();
		const messages = await storedMessages(session.id);
		expect(messages.map((message) => [message.role, message.content])).toEqual([
			[CHAT_ROLE.user, [{ type: CHAT_BLOCK.text, text: 'Najděte kolo' }]],
			[CHAT_ROLE.assistant, [{ type: CHAT_BLOCK.text, text: 'Našel jsem kolo.' }]],
		]);
		expect(
			await streamedEvents(
				await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`),
			),
		).toEqual([
			{ type: CHAT_STREAM_EVENT.tool, name: 'web_search', query: 'dětské kolo' },
			{ type: CHAT_STREAM_EVENT.text, text: 'Našel jsem kolo.' },
			{ type: CHAT_STREAM_EVENT.done },
		]);
		expect(
			await streamedEvents(
				await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=1`),
			),
		).toEqual([
			{ type: CHAT_STREAM_EVENT.text, text: 'Našel jsem kolo.' },
			{ type: CHAT_STREAM_EVENT.done },
		]);
		expect((await reportEvents(job.id, job.token, { events: [] })).status).toBe(401);
	});

	it('relays a web tool outcome and keeps it in the chat for a reload', async () => {
		const { session, job } = await startClaimedTurn('Najděte myčku');
		const outcome = {
			type: CHAT_STREAM_EVENT.toolResult,
			id: 'toolu_1',
			status: CHAT_TOOL_STATUS.error,
			error: { code: null, message: 'Request failed with status code 403' },
			durationMs: 1200,
			summary: null,
			debug: { input: '{"url":"https://mycky.heureka.cz/"}', result: 'Request failed' },
		};

		const reported = await reportEvents(job.id, job.token, {
			events: [
				{
					type: CHAT_STREAM_EVENT.tool,
					id: 'toolu_1',
					name: 'web_fetch',
					query: 'https://mycky.heureka.cz/',
				},
				{ ...outcome, name: 'web_fetch', query: 'https://mycky.heureka.cz/' },
			],
		});
		await reportEvents(job.id, job.token, { status: 'done' });

		expect(reported.status).toBe(200);
		expect(
			await streamedEvents(
				await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`),
			),
		).toEqual([
			{
				type: CHAT_STREAM_EVENT.tool,
				id: 'toolu_1',
				name: 'web_fetch',
				query: 'https://mycky.heureka.cz/',
			},
			outcome,
			{ type: CHAT_STREAM_EVENT.done },
		]);
		const answer = (await storedMessages(session.id)).find(
			(message) => message.role === CHAT_ROLE.assistant,
		);
		expect(answer?.content).toEqual([
			{
				type: CHAT_BLOCK.webTool,
				id: 'toolu_1',
				name: 'web_fetch',
				query: 'https://mycky.heureka.cz/',
				isError: true,
				error: { code: null, message: 'Request failed with status code 403' },
				summary: null,
				durationMs: 1200,
				debug: outcome.debug,
			},
		]);
	});

	it('gives the raw tool input and result on reload only to a chat runner user', async () => {
		const { session, job } = await startClaimedTurn('Najděte myčku');
		const debug = {
			input: JSON.stringify({ url: 'https://mycky.heureka.cz/' }, null, 2),
			result: 'Page text',
		};
		await reportEvents(job.id, job.token, {
			events: [
				{
					type: CHAT_STREAM_EVENT.toolResult,
					id: 'toolu_1',
					name: 'web_fetch',
					query: 'https://mycky.heureka.cz/',
					status: CHAT_TOOL_STATUS.ok,
					error: null,
					durationMs: 1200,
					summary: null,
					debug,
				},
			],
			status: 'done',
		});

		const ownerView = await readChatSessionView(MANAGER, session.id);
		chatSwitches.runner = false;
		const userView = await readChatSessionView(MANAGER, session.id);

		const toolsOf = (view: ChatSessionView) =>
			view.messages.flatMap((message) => message.tools);
		expect(toolsOf(ownerView)).toEqual([expect.objectContaining({ id: 'toolu_1', debug })]);
		expect(toolsOf(userView)).toEqual([expect.objectContaining({ id: 'toolu_1' })]);
		expect(toolsOf(userView)[0]).not.toHaveProperty('debug');
	});

	it('ignores a retried report the app already applied', async () => {
		const { session, job } = await startClaimedTurn();
		const report = {
			sequence: lastReportSequence + 1,
			events: [{ type: CHAT_STREAM_EVENT.text, text: 'Našel jsem kolo.' }],
		};

		const first = await reportEvents(job.id, job.token, report);
		const retried = await reportEvents(job.id, job.token, report);

		expect(await first.json()).toEqual({ cancelled: false });
		expect(await retried.json()).toEqual({ cancelled: false });
		expect((await readJob(job.id)).events).toEqual(report.events);
		expect(
			(await storedMessages(session.id)).filter(
				(message) => message.role === CHAT_ROLE.assistant,
			),
		).toHaveLength(1);
	});

	it('accepts a job token only for its own job while that job runs', async () => {
		const { job } = await startClaimedTurn();
		const { job: otherJob } = await startClaimedTurn();

		expect((await callMcp(job.id, 'wrong-token', 'tools/list', {})).status).toBe(401);
		expect((await callMcp(job.id, null, 'tools/list', {})).status).toBe(401);
		expect((await callMcp(job.id, 'runner-secret', 'tools/list', {})).status).toBe(401);
		expect((await reportEvents(job.id, 'runner-secret', { events: [] })).status).toBe(401);
		expect((await callMcp(otherJob.id, job.token, 'tools/list', {})).status).toBe(401);
		expect((await reportEvents(otherJob.id, job.token, { events: [] })).status).toBe(401);
		expect((await callMcp(job.id, job.token, 'tools/list', {})).status).toBe(200);

		await reportEvents(job.id, job.token, { status: 'done' });

		expect((await callMcp(job.id, job.token, 'tools/list', {})).status).toBe(401);
	});

	it('ends a failed job with the provider error', async () => {
		const { session, job } = await startClaimedTurn();

		await reportEvents(job.id, job.token, { status: 'failed' });

		expect(await readJob(job.id)).toMatchObject({
			status: CHAT_RUNNER_JOB_STATUS.failed,
			error: CHAT_TURN_ERROR.providerFailed,
		});
		expect(
			await streamedEvents(
				await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`),
			),
		).toEqual([{ type: CHAT_STREAM_EVENT.error, error: CHAT_TURN_ERROR.providerFailed }]);
	});

	it('refuses reports without the job token or with events the runner does not send', async () => {
		const { job } = await startClaimedTurn();

		expect((await reportEvents(job.id, 'wrong-token', { events: [] })).status).toBe(401);
		const forged = await reportEvents(job.id, job.token, {
			events: [{ type: CHAT_STREAM_EVENT.proposal, proposalId: 'p1', applied: true }],
		});
		expect(forged.status).toBe(400);
		const unnumbered = await handleChatRunnerEvents({
			request: runnerRequest(`/chat-runner/jobs/${job.id}/events`, `Bearer ${job.token}`, {
				events: [{ type: CHAT_STREAM_EVENT.text, text: 'Bez čísla' }],
			}),
			url: new URL(`${ORIGIN}/chat-runner/jobs/${job.id}/events`),
			params: { jobId: job.id },
		});
		expect(unnumbered.status).toBe(400);
		expect((await readJob(job.id)).events).toEqual([]);
	});

	it('refuses a web tool outcome that is still running, too large or carries unknown fields', async () => {
		const { job } = await startClaimedTurn();
		const outcome = {
			type: CHAT_STREAM_EVENT.toolResult,
			id: 'toolu_1',
			name: 'web_fetch',
			query: 'https://mycky.heureka.cz/',
			status: CHAT_TOOL_STATUS.ok,
			error: null,
			durationMs: 1200,
			summary: null,
			debug: { input: '{}', result: 'page' },
		};
		const oversizedDebug = 'x'.repeat(CHAT_RUNNER_LIMITS.debugTextMaxLength + 1);

		for (const event of [
			{ ...outcome, status: CHAT_TOOL_STATUS.running },
			{ ...outcome, debug: { input: '{}', result: oversizedDebug } },
			{ ...outcome, page: 'The whole page' },
		]) {
			expect((await reportEvents(job.id, job.token, { events: [event] })).status).toBe(400);
		}
		expect((await readJob(job.id)).events).toEqual([]);
	});

	it('keeps an unclaimed job waiting for the runner when the browser drops the first response', async () => {
		const { session } = await newChat();
		const response = await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Ahoj' });

		await response.body?.cancel();
		await relayWindowsPass();

		const [waiting] = await sessionJobs(session.id);
		expect(waiting?.status).toBe(CHAT_RUNNER_JOB_STATUS.pending);
		expect((await claimJob()).id).toBe(waiting?.id);
	});

	it('keeps the job running when the browser drops a continuation, as a reload does', async () => {
		const { session, job } = await startClaimedTurn();
		const continuation = await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`);

		await continuation.body?.cancel();
		await relayWindowsPass();

		expect((await readJob(job.id)).status).toBe(CHAT_RUNNER_JOB_STATUS.running);
		const report = await reportEvents(job.id, job.token, {
			events: [{ type: CHAT_STREAM_EVENT.text, text: 'Pořád hledám.' }],
		});
		expect(await report.json()).toEqual({ cancelled: false });
		expect((await storedMessages(session.id)).at(-1)?.content).toEqual([
			{ type: CHAT_BLOCK.text, text: 'Pořád hledám.' },
		]);
	});

	it('rejoins an unfinished turn after the text the chat already shows', async () => {
		const { session, job } = await startClaimedTurn();
		await reportEvents(job.id, job.token, {
			events: [
				{ type: CHAT_STREAM_EVENT.tool, name: 'web_search', query: 'dětské kolo' },
				{ type: CHAT_STREAM_EVENT.text, text: 'Hledám kola.' },
			],
		});

		const rejoinUrl = await activeChatTurnUrl(session.id, TEST_LIMITS);

		expect(rejoinUrl).toBe(`/chat/${session.id}/turns/${job.id}?cursor=2`);
		await reportEvents(job.id, job.token, {
			events: [{ type: CHAT_STREAM_EVENT.text, text: 'Našel jsem kolo.' }],
			status: 'done',
		});
		expect(await streamedEvents(await continueTurn(rejoinUrl ?? ''))).toEqual([
			{ type: CHAT_STREAM_EVENT.text, text: '\n\nNašel jsem kolo.' },
			{ type: CHAT_STREAM_EVENT.done },
		]);
		expect(await activeChatTurnUrl(session.id, TEST_LIMITS)).toBeNull();
	});

	it('stops the turn on the user’s Stop and tells the runner', async () => {
		const { session, job } = await startClaimedTurn();

		await stopChatRunnerTurn(session.id, null);

		expect((await readJob(job.id)).status).toBe(CHAT_RUNNER_JOB_STATUS.cancelled);
		expect(await activeChatTurnUrl(session.id, TEST_LIMITS)).toBeNull();
		const report = await reportEvents(job.id, job.token, {
			events: [{ type: CHAT_STREAM_EVENT.text, text: 'Pozdě' }],
		});
		expect(await report.json()).toEqual({ cancelled: true });
		expect((await readJob(job.id)).events).toEqual([]);
		expect(
			await streamedEvents(
				await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`),
			),
		).toEqual([{ type: CHAT_STREAM_EVENT.error, error: CHAT_TURN_ERROR.incomplete }]);
	});

	it('stops the turn the user named once it runs', async () => {
		const { session } = await newChat();
		const turnId = crypto.randomUUID();
		await streamedEvents(
			await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Ahoj', turnId }),
		);

		await stopChatRunnerTurn(session.id, turnId);

		expect((await sessionJobs(session.id)).map((job) => job.status)).toEqual([
			CHAT_RUNNER_JOB_STATUS.cancelled,
		]);
	});

	it('stops a turn whose Stop reached the server before the turn did', async () => {
		const { session } = await newChat();
		const turnId = crypto.randomUUID();

		await stopChatRunnerTurn(session.id, turnId);
		const turn = await postTurn(session.id, {
			kind: CHAT_TURN_KIND.message,
			text: 'Ahoj',
			turnId,
		});

		expect(turn.status).toBe(409);
		expect(await activeChatTurnUrl(session.id, TEST_LIMITS)).toBeNull();
		expect((await sessionJobs(session.id)).map((job) => job.status)).toEqual([
			CHAT_RUNNER_JOB_STATUS.cancelled,
		]);
		// The message stays, unanswered, so the chat offers to retry it.
		expect((await storedMessages(session.id)).map((message) => message.role)).toEqual([
			CHAT_ROLE.user,
		]);
	});

	it('starts each further text block of the answer on a new paragraph', async () => {
		const { session, job } = await startClaimedTurn();
		await reportEvents(job.id, job.token, {
			events: [
				{ type: CHAT_STREAM_EVENT.text, text: 'Hledám.' },
				{ type: CHAT_STREAM_EVENT.text, text: 'Našel jsem kolo.' },
				{ type: CHAT_STREAM_EVENT.tool, name: 'web_search', query: 'kolo' },
				{ type: CHAT_STREAM_EVENT.text, text: 'Přidávám ho.' },
			],
			status: 'done',
		});

		const relayed = await streamedEvents(
			await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`),
		);
		const rejoined = await streamedEvents(
			await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=1`),
		);

		const answer = [
			{ type: CHAT_STREAM_EVENT.text, text: 'Hledám.' },
			{ type: CHAT_STREAM_EVENT.text, text: '\n\nNašel jsem kolo.' },
			{ type: CHAT_STREAM_EVENT.tool, name: 'web_search', query: 'kolo' },
			{ type: CHAT_STREAM_EVENT.text, text: 'Přidávám ho.' },
			{ type: CHAT_STREAM_EVENT.done },
		];
		expect(relayed).toEqual(answer);
		expect(rejoined).toEqual(answer.slice(1));
	});

	it('keeps a turn running when a relay window ends without the browser leaving', async () => {
		const { session, job } = await startClaimedTurn();

		const events = await streamedEvents(
			await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`),
		);

		expect(events.map((event) => event.type)).toEqual([CHAT_STREAM_EVENT.continue]);
		expect((await readJob(job.id)).status).toBe(CHAT_RUNNER_JOB_STATUS.running);
	});

	it('answers a report for a job the user already cancelled with the order to stop', async () => {
		const { job } = await startClaimedTurn();
		await getDb()
			.update(chatRunnerJob)
			.set({ status: CHAT_RUNNER_JOB_STATUS.cancelled })
			.where(eq(chatRunnerJob.id, job.id));

		const report = await reportEvents(job.id, job.token, {
			events: [{ type: CHAT_STREAM_EVENT.text, text: 'Pozdě' }],
		});
		expect(await report.json()).toEqual({ cancelled: true });
		expect((await readJob(job.id)).events).toEqual([]);
	});

	it('offers the chat tools over MCP and makes each change call a proposal of the chat', async () => {
		const { wishlist, session, job } = await startClaimedTurn();

		const listed = (await (await callMcp(job.id, job.token, 'tools/list', {})).json()) as {
			result: { tools: { name: string }[] };
		};
		const toolNames = listed.result.tools.map((tool) => tool.name);
		expect(toolNames).toEqual(expect.arrayContaining(['readWishlistGifts', 'createGift']));
		expect(toolNames).not.toContain('listWishlists');

		const called = (await (
			await callMcp(job.id, job.token, 'tools/call', {
				name: 'createGift',
				arguments: { wishlistId: wishlist.id, name: 'Kolo' },
			})
		).json()) as { result: { content: { type: string; text: string }[]; isError: boolean } };

		expect(called.result.isError).toBe(false);
		const toolOutput = JSON.parse(called.result.content[0]?.text ?? '{}') as {
			proposalId: string;
			applied: boolean;
		};
		expect(toolOutput.applied).toBe(false);
		const [proposal] = await getDb()
			.select()
			.from(changeProposal)
			.where(eq(changeProposal.id, toolOutput.proposalId));
		expect(proposal).toMatchObject({
			wishlistId: wishlist.id,
			submitterUserId: MANAGER_ID,
			channel: OPERATION_CHANNEL.chatbot,
		});
		const assistantMessages = (await storedMessages(session.id)).filter(
			(message) => message.role === CHAT_ROLE.assistant,
		);
		expect(assistantMessages).toHaveLength(1);
		expect(assistantMessages[0]?.proposalId).toBe(toolOutput.proposalId);
		expect(assistantMessages[0]?.content.map((block) => block.type)).toEqual([
			CHAT_BLOCK.toolCall,
			CHAT_BLOCK.toolResult,
		]);
		const toolCallId =
			assistantMessages[0]?.content[0]?.type === CHAT_BLOCK.toolCall
				? assistantMessages[0].content[0].id
				: '';
		expect((await readJob(job.id)).events).toEqual([
			{ type: CHAT_STREAM_EVENT.tool, id: toolCallId, name: 'createGift', query: null },
			{
				type: CHAT_STREAM_EVENT.toolResult,
				id: toolCallId,
				status: CHAT_TOOL_STATUS.ok,
				error: null,
				durationMs: expect.any(Number),
				summary: { kind: CHAT_TOOL_SUMMARY.proposal, applied: false },
				debug: { input: expect.any(String), result: expect.any(String) },
			},
			{ type: CHAT_STREAM_EVENT.proposal, proposalId: toolOutput.proposalId, applied: false },
		]);
	});

	it('applies an MCP change at once when the chat fast-forwards', async () => {
		const { wishlist, session, job } = await startClaimedTurn();
		await setChatFastForward(session.id, true);

		const called = (await (
			await callMcp(job.id, job.token, 'tools/call', {
				name: 'createGift',
				arguments: { wishlistId: wishlist.id, name: 'Kolo' },
			})
		).json()) as { result: { content: { type: string; text: string }[]; isError: boolean } };

		const toolOutput = JSON.parse(called.result.content[0]?.text ?? '{}') as {
			proposalId: string;
			applied: boolean;
		};
		expect(toolOutput.applied).toBe(true);
		expect((await readJob(job.id)).events).toContainEqual({
			type: CHAT_STREAM_EVENT.proposal,
			proposalId: toolOutput.proposalId,
			applied: true,
		});
	});

	it('tells the next turn which proposals the user rejected and which applied, with the applied gift', async () => {
		const { wishlist, session, job } = await startClaimedTurn();
		async function proposeGift(name: string): Promise<string> {
			const called = (await (
				await callMcp(job.id, job.token, 'tools/call', {
					name: 'createGift',
					arguments: { wishlistId: wishlist.id, name },
				})
			).json()) as { result: { content: { text: string }[] } };
			return (JSON.parse(called.result.content[0]?.text ?? '{}') as { proposalId: string })
				.proposalId;
		}
		const rejectedId = await proposeGift('Sagrada');
		const appliedId = await proposeGift('Kolo');
		await discardChangeProposal({ id: MANAGER_ID }, rejectedId);
		const [appliedProposal] = await getDb()
			.select({ rows: changeProposal.rows })
			.from(changeProposal)
			.where(eq(changeProposal.id, appliedId));
		await applyChangeProposalRows(
			MANAGER,
			appliedId,
			acceptEveryReadyRow(appliedProposal?.rows ?? []),
		);
		await reportEvents(job.id, job.token, { status: 'done' });

		await streamedEvents(
			await postTurn(session.id, { kind: CHAT_TURN_KIND.message, text: 'Přidejte obrázek' }),
		);

		const [, nextJob] = await sessionJobs(session.id);
		const [createdGift] = await getDb()
			.select({ id: gift.id })
			.from(gift)
			.where(and(eq(gift.wishlistId, wishlist.id), eq(gift.name, 'Kolo')));
		expect(createdGift).toBeDefined();
		expect(nextJob?.prompt).toContain(`[Proposal ${rejectedId} is now discarded]`);
		expect(nextJob?.prompt).toContain(
			`[Proposal ${appliedId} is now applied]\ncreateGift applied, result `,
		);
		expect(nextJob?.prompt).toContain(createdGift?.id);
		for (const state of Object.values(CHANGE_PROPOSAL_STATE)) {
			expect(nextJob?.systemPrompt).toContain(state);
		}
	});

	it('answers an MCP change to a gift that does not exist as the gift not being found', async () => {
		const { job } = await startClaimedTurn();

		const called = (await (
			await callMcp(job.id, job.token, 'tools/call', {
				name: 'updateGift',
				arguments: { id: 'gift-of-a-rejected-proposal', name: 'Sagrada' },
			})
		).json()) as { result: { content: { text: string }[]; isError: boolean } };

		expect(called.result.isError).toBe(true);
		expect(JSON.parse(called.result.content[0]?.text ?? '{}')).toMatchObject({
			error: { code: SERVER_ERROR.GIFT_NOT_FOUND },
		});
	});

	it('reports a failing MCP tool as an error with its code, message and debug view', async () => {
		const { session, job } = await startClaimedTurn();

		await callMcp(job.id, job.token, 'tools/call', {
			name: 'updateGift',
			arguments: { id: 'gift-of-a-rejected-proposal', name: 'Sagrada' },
		});

		const events = (await readJob(job.id)).events;
		const toolCallId = events[0]?.type === CHAT_STREAM_EVENT.tool ? events[0].id : undefined;
		expect(events).toEqual([
			{ type: CHAT_STREAM_EVENT.tool, id: toolCallId, name: 'updateGift', query: null },
			{
				type: CHAT_STREAM_EVENT.toolResult,
				id: toolCallId,
				status: CHAT_TOOL_STATUS.error,
				error: { code: SERVER_ERROR.GIFT_NOT_FOUND, message: expect.any(String) },
				durationMs: expect.any(Number),
				summary: null,
				debug: {
					input: expect.stringContaining('gift-of-a-rejected-proposal'),
					result: expect.stringContaining(SERVER_ERROR.GIFT_NOT_FOUND),
				},
			},
		]);
		const [answer] = (await storedMessages(session.id)).filter(
			(message) => message.role === CHAT_ROLE.assistant,
		);
		expect(answer?.proposalId).toBeNull();
		expect(answer?.content).toContainEqual(
			expect.objectContaining({
				type: CHAT_BLOCK.toolResult,
				toolCallId,
				isError: true,
			}),
		);
	});

	it('refuses MCP calls for a job that no longer runs', async () => {
		const { job } = await startClaimedTurn();
		await getDb()
			.update(chatRunnerJob)
			.set({ status: CHAT_RUNNER_JOB_STATUS.cancelled })
			.where(eq(chatRunnerJob.id, job.id));

		const response = await callMcp(job.id, job.token, 'tools/list', {});

		expect(response.status).toBe(409);
	});

	it('continues a turn only for its own chat’s user', async () => {
		const { session, job } = await startClaimedTurn();
		const url = `/chat/${session.id}/turns/${job.id}?cursor=0`;
		const { session: otherUsersChat } = await newChat(RECIPIENT_ID);
		const { session: otherOwnChat } = await newChat();

		expect((await continueTurn(url, null)).status).toBe(401);
		await expect(
			continueTurn(`/chat/${otherUsersChat.id}/turns/${job.id}?cursor=0`),
		).rejects.toMatchObject({ status: 404 });
		await expect(continueTurn(url, { id: RECIPIENT_ID })).rejects.toMatchObject({
			status: 404,
		});
		expect(
			(await continueTurn(`/chat/${otherOwnChat.id}/turns/${job.id}?cursor=0`)).status,
		).toBe(404);
	});

	it('replays a continuation from the start when its cursor is not a count', async () => {
		const { session, job } = await startClaimedTurn();
		await reportEvents(job.id, job.token, {
			events: [{ type: CHAT_STREAM_EVENT.text, text: 'Hotovo.' }],
			status: 'done',
		});

		for (const cursor of ['abc', '-3', '']) {
			expect(
				await streamedEvents(
					await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=${cursor}`),
				),
			).toEqual([
				{ type: CHAT_STREAM_EVENT.text, text: 'Hotovo.' },
				{ type: CHAT_STREAM_EVENT.done },
			]);
		}
	});

	it('fails a job nobody claimed in time as the runner being offline', async () => {
		const { session } = await newChat();
		const job = await createJobForChat(
			session.id,
			new Date(Date.now() - CHAT_RUNNER_LIMITS.runnerOfflineMs - 1000),
		);

		const events = await streamedEvents(
			await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`),
		);

		expect(events).toEqual([
			{ type: CHAT_STREAM_EVENT.error, error: CHAT_TURN_ERROR.runnerOffline },
		]);
		expect(await readJob(job.id)).toMatchObject({
			status: CHAT_RUNNER_JOB_STATUS.failed,
			error: CHAT_TURN_ERROR.runnerOffline,
		});
	});

	it('fails a claimed job whose runner went silent', async () => {
		const { session, job } = await startClaimedTurn();
		await getDb()
			.update(chatRunnerJob)
			.set({ updatedAt: new Date(Date.now() - CHAT_RUNNER_LIMITS.heartbeatTimeoutMs - 1000) })
			.where(eq(chatRunnerJob.id, job.id));

		const events = await streamedEvents(
			await continueTurn(`/chat/${session.id}/turns/${job.id}?cursor=0`),
		);

		expect(events).toEqual([
			{ type: CHAT_STREAM_EVENT.error, error: CHAT_TURN_ERROR.providerFailed },
		]);
	});
});
