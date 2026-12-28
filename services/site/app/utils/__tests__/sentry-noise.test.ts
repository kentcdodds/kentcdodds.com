import { expect, test } from 'vitest'
import {
	noteFailedDataProtocolNetworkFetch,
	resetFailedDataProtocolNetworkFetchForTests,
} from '../react-router-data-protocol-network.ts'
import {
	SENTRY_DENY_URLS,
	SENTRY_IGNORE_ERRORS,
	hasInjectedFetchInterceptorBreadcrumbs,
	hasOnlyUnusableOrHtmlDocumentStackFrames,
	hasOnlyUnusableStackFrames,
	isBrokenClientFetchContractError,
	isBrowserExtensionError,
	isCloudflareEdgeErrorHtml,
	isCloudflareEdgeRouteError,
	isCustomEventUnhandledRejectionNoise,
	isDegradedUiPerformanceEvent,
	isHtmlDocumentAsScriptNoise,
	isHtmlDocumentScriptFilename,
	isHtmlPageTranslated,
	isInjectedBlobAddListenerError,
	isInjectedEvalDaysRenderError,
	isInjectedInputOnchangeLocationError,
	isInjectedPostUserDataFetchError,
	isInjectedReaderSelfFetchError,
	isInjectedUserscriptNoise,
	isObscuraHeadlessBrowserNoise,
	isPageTranslatorCallStackOverflow,
	isReactRouterCsrfAbortError,
	isReactRouterClientDataNetworkErrorEvent,
	isReactRouterDataProtocolNoise,
	isReactRouterNavigationAbortNoise,
	isReactRouterEdgeHttpStatusError,
	isReactRouterSanitizedServerError,
	isReactRouterSanitizedServerErrorInstance,
	isReactRouterSpaNavNetworkError,
	isReactSchedulerAlreadyWorkingNoise,
	isTranslatorDomMutationNoise,
	isWalletUserRejection,
	shouldDropSentryEvent,
} from '../sentry-noise.ts'

const injectedFetchInterceptorBreadcrumbs = [
	{
		category: 'console',
		message:
			'URL: https://kentcdodds.com/__manifest?paths=%2Fcourses&version=abc',
		data: {
			arguments: [
				'URL:',
				'https://kentcdodds.com/__manifest?paths=%2Fcourses&version=abc',
			],
		},
	},
	{
		category: 'console',
		message: 'Options: [object Object]',
		data: { arguments: ['Options:', { headers: '[Object]' }] },
	},
]

function matchesIgnoreError(message: string) {
	return SENTRY_IGNORE_ERRORS.some((pattern) => {
		if (typeof pattern === 'string') return message.includes(pattern)
		return pattern.test(message)
	})
}

function matchesDenyUrl(url: string) {
	return SENTRY_DENY_URLS.some((pattern) => pattern.test(url))
}

function createFathomPixelCleanupException() {
	return {
		type: 'TypeError',
		value: "Cannot read properties of null (reading 'removeChild')",
		mechanism: {
			type: 'auto.browser.browserapierrors.addEventListener',
			handled: false,
		},
		stacktrace: {
			frames: [
				{
					filename: 'https://cdn.usefathom.com/script.js',
					function: 'HTMLImageElement.<anonymous>',
					lineno: 1,
					colno: 5030,
					in_app: true,
				},
			],
		},
	}
}

test('drops the Fathom detached tracking pixel error', () => {
	const exception = createFathomPixelCleanupException()
	expect(shouldDropSentryEvent({ exception: { values: [exception] } })).toBe(
		true,
	)
})

test('drops the Fathom tracking pixel error with a Sentry SDK frame', () => {
	const exception = createFathomPixelCleanupException()
	exception.stacktrace.frames.unshift({
		filename: '/node_modules/@sentry/browser/build/helpers.js',
		function: 'sentryWrapped',
		lineno: 10,
		colno: 2,
		in_app: true,
	})
	expect(shouldDropSentryEvent({ exception: { values: [exception] } })).toBe(
		true,
	)
})

test.each([
	['Proxy.<anonymous>', true],
	['handlePageview', false],
])('classifies a monitoring bundle frame with function %s', (fn, drop) => {
	const exception = createFathomPixelCleanupException()
	// Without the addEventListener mechanism, unmapped bundle frames need an
	// explicit Sentry wrapper name.
	exception.mechanism.type = 'auto.browser.global_handlers.onerror'
	exception.stacktrace.frames.unshift({
		filename: 'https://kentcdodds.com/assets/monitoring.client-WofqKXz_.js',
		function: fn,
		lineno: 1,
		colno: 120,
		in_app: true,
	})
	expect(shouldDropSentryEvent({ exception: { values: [exception] } })).toBe(
		drop,
	)
})

test('keeps the Fathom tracking pixel error when a first-party frame is present', () => {
	const exception = createFathomPixelCleanupException()
	exception.mechanism.type = 'auto.browser.global_handlers.onerror'
	exception.stacktrace.frames.unshift({
		filename: 'https://kentcdodds.com/assets/entry.client-AbCd1234.js',
		function: 'handlePageview',
		lineno: 10,
		colno: 2,
		in_app: true,
	})
	expect(shouldDropSentryEvent({ exception: { values: [exception] } })).toBe(
		false,
	)
	expect(matchesDenyUrl('https://cdn.usefathom.com/script.js')).toBe(false)
})

function createProductionFathomPixelCleanupEvent() {
	const exception = createFathomPixelCleanupException()
	// Real KCD-10Y shape at beforeSend time (before sourcemaps): Sentry's
	// `sentryWrapped` listener wrapper is a minified same-origin vendor chunk.
	exception.stacktrace.frames.unshift({
		filename: 'https://kentcdodds.com/assets/vendor-XyZ12345.js',
		function: 'HTMLImageElement.n',
		lineno: 1,
		colno: 4321,
		in_app: true,
	})
	return {
		request: {
			url: 'https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications',
		},
		exception: { values: [exception] },
	}
}

test('drops the Fathom tracking pixel error with an unmapped Sentry wrapper bundle frame (KCD-10Y)', () => {
	expect(shouldDropSentryEvent(createProductionFathomPixelCleanupEvent())).toBe(
		true,
	)
})

test('keeps the Fathom-shaped error when the throwing frame is not Fathom', () => {
	const event = createProductionFathomPixelCleanupEvent()
	const frames = event.exception.values[0]!.stacktrace.frames
	frames.reverse()
	expect(shouldDropSentryEvent(event)).toBe(false)
})

test('keeps the Fathom-shaped error without the addEventListener mechanism', () => {
	const event = createProductionFathomPixelCleanupEvent()
	event.exception.values[0]!.mechanism.type =
		'auto.browser.global_handlers.onerror'
	expect(shouldDropSentryEvent(event)).toBe(false)
})

test('keeps the Fathom-shaped error with more than one bundle frame', () => {
	const event = createProductionFathomPixelCleanupEvent()
	event.exception.values[0]!.stacktrace.frames.unshift({
		filename: 'https://kentcdodds.com/assets/entry.client-AbCd1234.js',
		function: 'handlePageview',
		lineno: 10,
		colno: 2,
		in_app: true,
	})
	expect(shouldDropSentryEvent(event)).toBe(false)
})

test('keeps the Fathom-shaped error with a cross-origin bundle frame', () => {
	const event = createProductionFathomPixelCleanupEvent()
	event.exception.values[0]!.stacktrace.frames[0]!.filename =
		'https://evil.example/assets/vendor-XyZ12345.js'
	expect(shouldDropSentryEvent(event)).toBe(false)
})

test('filters Outlook SafeLinks Non-Error rejection (KCD-1K)', () => {
	expect(
		matchesIgnoreError(
			'Non-Error promise rejection captured with value: Object Not Found Matching Id:2, MethodName:update, ParamCount:4',
		),
	).toBe(true)
})

test('filters Firefox for iOS __firefox__ bridge (KCD-RB)', () => {
	expect(matchesIgnoreError("Can't find variable: __firefox__")).toBe(true)
	expect(matchesIgnoreError('__firefox__ is not defined')).toBe(true)
})

test('filters Brave iOS __firefox__ / ethereum bridge TypeErrors (KCD-2K)', () => {
	expect(
		matchesIgnoreError(
			"undefined is not an object (evaluating 'window.__firefox__.reader')",
		),
	).toBe(true)
	expect(
		matchesIgnoreError(
			"TypeError: undefined is not an object (evaluating 'window.__firefox__.pagedata')",
		),
	).toBe(true)
	expect(
		matchesIgnoreError(
			"undefined is not an object (evaluating 'window.ethereum.selectedAddress = undefined')",
		),
	).toBe(true)
	// Generic undefined-is-not-an-object must still alert.
	expect(matchesIgnoreError('undefined is not an object')).toBe(false)
	expect(
		matchesIgnoreError(
			"undefined is not an object (evaluating 'someOtherThing.foo')",
		),
	).toBe(false)
})

test('filters WebExtension runtime.sendMessage tab-not-found (KCD-JC)', () => {
	expect(
		matchesIgnoreError('Invalid call to runtime.sendMessage(). Tab not found.'),
	).toBe(true)
})

test('filters injected extension post Method not found (KCD-W9)', () => {
	expect(matchesIgnoreError('Error invoking post: Method not found')).toBe(true)
})

test('filters Chrome extension receiving-end-gone messaging (KCD-10F)', () => {
	expect(
		matchesIgnoreError(
			'Could not establish connection. Receiving end does not exist.',
		),
	).toBe(true)
	expect(
		matchesIgnoreError(
			'Could not establish connection. Receiving end does not exist',
		),
	).toBe(true)
	// Generic connection failures must still alert.
	expect(matchesIgnoreError('Could not establish connection.')).toBe(false)
	expect(matchesIgnoreError('Receiving end does not exist.')).toBe(false)
})

test('filters injected Symbol.hasInstance redefine (KCD-10E)', () => {
	expect(
		matchesIgnoreError(
			"can't redefine non-configurable property Symbol.hasInstance",
		),
	).toBe(true)
	expect(
		matchesIgnoreError(
			'Cannot redefine non-configurable property: Symbol.hasInstance',
		),
	).toBe(true)
	expect(
		matchesIgnoreError('Cannot redefine property: Symbol.hasInstance'),
	).toBe(true)
	// Generic redefine / TypeError must still alert.
	expect(
		matchesIgnoreError("can't redefine non-configurable property foo"),
	).toBe(false)
	expect(matchesIgnoreError('Cannot redefine property: length')).toBe(false)
})

test('scopes EIP-1193 wallet user rejection (KCD-ZV)', () => {
	expect(matchesIgnoreError('user rejected the request')).toBe(false)

	expect(
		isWalletUserRejection(
			{},
			{
				originalException: { code: 4001, message: 'User rejected the request' },
			},
		),
	).toBe(true)

	expect(
		isWalletUserRejection({
			exception: {
				values: [
					{
						type: 'UnhandledRejection',
						value:
							'Non-Error promise rejection captured with value: user rejected the request',
					},
				],
			},
		}),
	).toBe(true)

	expect(
		isWalletUserRejection({
			exception: {
				values: [
					{
						type: 'Error',
						value: 'user rejected the request',
						stacktrace: {
							frames: [{ filename: '/app/routes/checkout.tsx' }],
						},
					},
				],
			},
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'UnhandledRejection',
							value:
								'Non-Error promise rejection captured with value: user rejected the request',
						},
					],
				},
			},
			{
				originalException: { code: 4001, message: 'User rejected the request' },
			},
		),
	).toBe(true)
})

test('filters EIP-1193 provider disconnect non-Error rejection (KCD-YX)', () => {
	const objectCaptured =
		'Object captured as promise rejection with keys: code, message, stack'
	expect(matchesIgnoreError(objectCaptured)).toBe(false)

	expect(
		isWalletUserRejection({
			exception: {
				values: [{ type: 'UnhandledRejection', value: objectCaptured }],
			},
			extra: {
				__serialized__: {
					code: 4900,
					message: 'The provider is disconnected from all chains.',
					stack:
						'Error: The provider is disconnected from all chains.\n    at chrome-extension://acmacodkjbdgmoleebolmdjonilkdbch/background.js:4:7655111',
				},
			},
		}),
	).toBe(true)

	expect(
		isWalletUserRejection(
			{
				exception: {
					values: [{ type: 'UnhandledRejection', value: objectCaptured }],
				},
			},
			{
				originalException: {
					code: 4900,
					message: 'The provider is disconnected from all chains.',
				},
			},
		),
	).toBe(true)

	// Generic object-captured noise without provider signal must stay.
	expect(
		isWalletUserRejection({
			exception: {
				values: [{ type: 'UnhandledRejection', value: objectCaptured }],
			},
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent({
			exception: {
				values: [{ type: 'UnhandledRejection', value: objectCaptured }],
			},
			extra: {
				__serialized__: {
					code: 4900,
					message: 'The provider is disconnected from all chains.',
					stack:
						'Error: The provider is disconnected from all chains.\n    at chrome-extension://lgmpcpglpngdoalbgeoldeajfclnhafa/background.js:141:142584',
				},
			},
		}),
	).toBe(true)
})

test('filters Safari CustomEvent unhandledrejection noise (KCD-S8)', () => {
	const customEventMessage =
		'Event `CustomEvent` (type=unhandledrejection) captured as promise rejection'
	expect(matchesIgnoreError(customEventMessage)).toBe(true)

	expect(
		isCustomEventUnhandledRejectionNoise({
			exception: {
				values: [{ type: 'CustomEvent', value: customEventMessage }],
			},
			extra: {
				__serialized__: {
					type: 'unhandledrejection',
					isTrusted: false,
					detail: null,
					target: '[object Window]',
					currentTarget: '[object Window]',
				},
			},
		}),
	).toBe(true)

	expect(
		isCustomEventUnhandledRejectionNoise({
			exception: {
				values: [{ type: 'Error', value: 'real app failure' }],
			},
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent({
			exception: {
				values: [{ type: 'CustomEvent', value: customEventMessage }],
			},
		}),
	).toBe(true)
})

test('filters Android in-app browser postMessage bridge (KCD-ZM)', () => {
	expect(
		matchesIgnoreError('Error invoking postMessage: Java object is gone'),
	).toBe(true)
	expect(matchesDenyUrl('iabjs://navigation_performance_logger_android')).toBe(
		true,
	)
})

test('filters injected og:type meta scrapers (KCD-2K family)', () => {
	expect(
		matchesIgnoreError(
			"null is not an object (evaluating 'document.querySelector(\"meta[property='og:type']\").content')",
		),
	).toBe(true)
})

test('filters injected elem.firstChild parsers (KCD-ZZ)', () => {
	expect(
		matchesIgnoreError(
			"undefined is not an object (evaluating 'elem.firstChild')",
		),
	).toBe(true)
})

test('filters React Router superseded-navigation AbortError (KCD-10D)', () => {
	const reactRouterNavAbortEvent = {
		exception: {
			values: [
				{
					type: 'AbortError',
					value: 'signal is aborted without reason',
					stacktrace: {
						frames: [
							{
								filename:
									'../../../node_modules/react-router/dist/development/chunk.mjs',
								function: 'startNavigation',
								inApp: false,
							},
							{
								filename:
									'../../../node_modules/react-router/dist/development/chunk.mjs',
								function: 'navigate',
								inApp: false,
							},
							{
								filename:
									'../../../node_modules/react-router/dist/development/chunk.mjs',
								function: 'handleClick',
								inApp: false,
							},
							{
								filename:
									'../../../node_modules/@sentry/react-router/build/esm/client/hydratedRouter.js',
								function: 'hydratedRouter.router.navigate',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isReactRouterNavigationAbortNoise(reactRouterNavAbortEvent)).toBe(true)
	expect(shouldDropSentryEvent(reactRouterNavAbortEvent)).toBe(true)
	expect(matchesIgnoreError('signal is aborted without reason')).toBe(false)
	expect(matchesIgnoreError('The operation was aborted.')).toBe(false)
	expect(matchesIgnoreError('The user aborted a request')).toBe(false)

	const operationAbortedEvent = {
		exception: {
			values: [
				{
					type: 'DOMException',
					value: 'The operation was aborted.',
					stacktrace: {
						frames: [
							{
								filename:
									'../../../node_modules/react-router/dist/development/chunk.mjs',
								function: 'doNavigate',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isReactRouterNavigationAbortNoise(operationAbortedEvent)).toBe(true)

	const userAbortedEvent = {
		exception: {
			values: [
				{
					type: 'AbortError',
					value: 'The user aborted a request',
					stacktrace: {
						frames: [
							{
								filename: 'react-router/dist/chunk.mjs',
								function: 'handleClick',
								inApp: false,
							},
							{
								filename: 'react-router/dist/chunk.mjs',
								function: 'navigate',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isReactRouterNavigationAbortNoise(userAbortedEvent)).toBe(true)

	const abortDomException = new DOMException(
		'signal is aborted without reason',
		'AbortError',
	)
	abortDomException.stack =
		'AbortError: signal is aborted without reason\n    at startNavigation (react-router/dist/development/chunk.mjs:1:1)'
	expect(abortDomException.code).toBe(20)
	expect(
		isReactRouterNavigationAbortNoise(
			{
				exception: {
					values: [
						{
							type: 'DOMException',
							value: 'signal is aborted without reason',
							stacktrace: {
								frames: [
									{
										filename:
											'../../../node_modules/react-router/dist/development/chunk.mjs',
										function: 'startNavigation',
										inApp: false,
									},
								],
							},
						},
					],
				},
			},
			{ originalException: abortDomException },
		),
	).toBe(true)

	// Message alone (no RR navigation stack) must not drop.
	expect(
		isReactRouterNavigationAbortNoise({
			exception: {
				values: [
					{
						type: 'AbortError',
						value: 'signal is aborted without reason',
					},
				],
			},
		}),
	).toBe(false)

	// Generic AbortError without a React Router navigation stack must not drop.
	expect(
		isReactRouterNavigationAbortNoise({
			exception: {
				values: [
					{
						type: 'AbortError',
						value: 'signal is aborted without reason',
						stacktrace: {
							frames: [
								{
									filename: '[native code]',
									function: 'fetch',
									inApp: false,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	// RR data-fetch abort frames without navigation functions are not enough.
	expect(
		isReactRouterNavigationAbortNoise({
			exception: {
				values: [
					{
						type: 'AbortError',
						value: 'The operation was aborted.',
						stacktrace: {
							frames: [
								{
									filename:
										'../../../node_modules/react-router/dist/development/chunk.mjs',
									function: 'fetchAndDecodeViaTurboStream',
									inApp: false,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	// In-app frames mean a real app AbortError — keep reporting.
	expect(
		isReactRouterNavigationAbortNoise({
			exception: {
				values: [
					{
						type: 'AbortError',
						value: 'signal is aborted without reason',
						stacktrace: {
							frames: [
								{
									filename: '/app/components/calls/recording-form.tsx',
									function: 'stopRecording',
									inApp: true,
								},
								{
									filename:
										'../../../node_modules/react-router/dist/development/chunk.mjs',
									function: 'startNavigation',
									inApp: false,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent({
			exception: {
				values: [
					{
						type: 'AbortError',
						value: 'signal is aborted without reason',
					},
				],
			},
		}),
	).toBe(false)
})

test('filters React Firefox scheduler re-entrancy (KCD-YT)', () => {
	const firefoxSchedulerEvent = {
		exception: {
			values: [
				{
					type: 'Error',
					value: 'Should not already be working.',
					stacktrace: {
						frames: [
							{
								filename:
									'../../../node_modules/scheduler/cjs/scheduler.production.js',
								function: 'performWorkUntilDeadline',
								inApp: false,
							},
							{
								filename:
									'../../../node_modules/react-dom/cjs/react-dom-client.production.js',
								function: 'performWorkOnRootViaSchedulerTask',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isReactSchedulerAlreadyWorkingNoise(firefoxSchedulerEvent)).toBe(true)
	expect(shouldDropSentryEvent(firefoxSchedulerEvent)).toBe(true)

	// Exact phrase alone (no scheduler/react-dom stack) must not drop.
	expect(
		isReactSchedulerAlreadyWorkingNoise({
			exception: {
				values: [
					{
						type: 'Error',
						value: 'Should not already be working.',
					},
				],
			},
		}),
	).toBe(false)

	// Mixed stack with an unrelated non-app frame must stay reportable.
	expect(
		isReactSchedulerAlreadyWorkingNoise({
			exception: {
				values: [
					{
						type: 'Error',
						value: 'Should not already be working.',
						stacktrace: {
							frames: [
								{
									filename: 'https://cdn.example.com/injected.js',
									function: 'hijack',
									inApp: false,
								},
								{
									filename:
										'../../../node_modules/react-dom/cjs/react-dom-client.production.js',
									function: 'performWorkOnRootViaSchedulerTask',
									inApp: false,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	// In-app frames mean a real app re-entrancy bug — keep reporting.
	expect(
		isReactSchedulerAlreadyWorkingNoise({
			exception: {
				values: [
					{
						type: 'Error',
						value: 'Should not already be working.',
						stacktrace: {
							frames: [
								{
									filename: '/app/routes/blog_/$slug.tsx',
									function: 'Blog',
									inApp: true,
								},
								{
									filename:
										'../../../node_modules/react-dom/cjs/react-dom-client.production.js',
									function: 'performWorkOnRootViaSchedulerTask',
									inApp: false,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)
})

test('filters translator DOM mutation NotFoundError (KCD-S5 / KCD-XQ / KCD-ZE)', () => {
	const chromeRemoveChild = {
		exception: {
			values: [
				{
					type: 'NotFoundError',
					value:
						"Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.",
					stacktrace: {
						frames: [
							{
								filename:
									'../../../../../node_modules/react-dom/cjs/react-dom-client.production.js',
								function: 'commitDeletionEffectsOnFiber',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isTranslatorDomMutationNoise(chromeRemoveChild)).toBe(true)
	expect(shouldDropSentryEvent(chromeRemoveChild)).toBe(true)

	const safariObjectNotFound = {
		exception: {
			values: [
				{
					type: 'NotFoundError',
					value: 'The object can not be found here.',
					stacktrace: {
						frames: [
							{
								filename:
									'../../../../../node_modules/react-dom/cjs/react-dom-client.production.js',
								function: 'commitDeletionEffectsOnFiber',
								inApp: false,
							},
							{
								filename: '[native code]',
								function: 'removeChild',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isTranslatorDomMutationNoise(safariObjectNotFound)).toBe(true)

	// Safari phrase alone (no react-dom stack) must not drop — too generic.
	expect(
		isTranslatorDomMutationNoise({
			exception: {
				values: [
					{
						type: 'NotFoundError',
						value: 'The object can not be found here.',
					},
				],
			},
		}),
	).toBe(false)

	// In-app frames mean a real app DOM bug — keep reporting.
	expect(
		isTranslatorDomMutationNoise({
			exception: {
				values: [
					{
						type: 'NotFoundError',
						value:
							"Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.",
						stacktrace: {
							frames: [
								{
									filename: '/app/routes/blog.tsx',
									function: 'Blog',
									inApp: true,
								},
								{
									filename:
										'../../../../../node_modules/react-dom/cjs/react-dom-client.production.js',
									function: 'commitDeletionEffectsOnFiber',
									inApp: false,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)
})

test('filters React Router single-fetch routeId skew (KCD-VP family)', () => {
	expect(
		matchesIgnoreError('No result found for routeId "routes/courses"'),
	).toBe(true)
	expect(
		matchesIgnoreError('No result found for routeId "routes/blog_/$slug"'),
	).toBe(true)
	expect(
		matchesIgnoreError(
			'No result found for routeId "routes/calls/$season/$episode/$slug"',
		),
	).toBe(true)
	expect(matchesIgnoreError('No result found for route')).toBe(false)
})

test('filters React Router sanitized Unexpected Server Error (KCD-SE)', () => {
	// Phrase alone must not be an ignoreErrors match — require empty stack.
	expect(matchesIgnoreError('Unexpected Server Error')).toBe(false)

	const sanitized = new Error('Unexpected Server Error')
	sanitized.stack = undefined
	expect(isReactRouterSanitizedServerErrorInstance(sanitized)).toBe(true)
	expect(isReactRouterSanitizedServerErrorInstance(new Error('boom'))).toBe(
		false,
	)

	const withStack = new Error('Unexpected Server Error')
	expect(isReactRouterSanitizedServerErrorInstance(withStack)).toBe(false)

	const emptyStackEvent = {
		exception: {
			values: [{ type: 'Error', value: 'Unexpected Server Error' }],
		},
	}
	expect(isReactRouterSanitizedServerError(emptyStackEvent)).toBe(true)
	expect(shouldDropSentryEvent(emptyStackEvent)).toBe(true)
	expect(
		isReactRouterSanitizedServerError({}, { originalException: sanitized }),
	).toBe(true)

	expect(
		isReactRouterSanitizedServerError({
			exception: {
				values: [
					{
						type: 'Error',
						value: 'Unexpected Server Error',
						stacktrace: {
							frames: [
								{
									filename: '/assets/app-routes.js',
									function: 'loader',
									inApp: true,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	// Filename omitted but still marked in-app — retain for triage.
	expect(
		isReactRouterSanitizedServerError({
			exception: {
				values: [
					{
						type: 'Error',
						value: 'Unexpected Server Error',
						stacktrace: {
							frames: [
								{
									filename: null,
									function: 'loader',
									inApp: true,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)
})

test('filters Instagram WKWebView messageHandlers bridge (KCD-ZR / KCD-ZC)', () => {
	expect(
		matchesIgnoreError(
			"undefined is not an object (evaluating 'window.webkit.messageHandlers')",
		),
	).toBe(true)
})

test('filters javascript-obfuscator a0_0x injectors (KCD-ZG)', () => {
	expect(matchesIgnoreError('a0_0x3b27 is not defined')).toBe(true)
	expect(matchesIgnoreError('a0_0xdeadbeef is not defined')).toBe(true)
	expect(matchesIgnoreError('myHelper is not defined')).toBe(false)
})

test('filters Check Point Zero Phishing zp_token inject (KCD-102)', () => {
	expect(matchesIgnoreError('zp_token is not defined')).toBe(true)
	expect(matchesIgnoreError("Can't find variable: zp_token")).toBe(true)
	expect(matchesIgnoreError('auth_token is not defined')).toBe(false)
	expect(
		matchesDenyUrl('https://zerophishing.iaas.checkpoint.com/3/zp.js'),
	).toBe(true)
	expect(
		matchesDenyUrl(
			'https://evil.example/zerophishing.iaas.checkpoint.com/payload.js',
		),
	).toBe(false)
})

test('filters WKWebView invalid-frame native errors (KCD-YV)', () => {
	expect(
		matchesIgnoreError(
			'Error Domain=WKErrorDomain Code=12 "JavaScript execution targeted an invalid frame"',
		),
	).toBe(true)
})

test('filters Sentry Replay cross-origin iframe Element probes (KCD-TF)', () => {
	expect(
		matchesIgnoreError(
			`Failed to read a named property 'Element' from 'Window': Blocked a frame with origin "https://kentcdodds.com" from accessing a cross-origin frame.`,
		),
	).toBe(true)
})

test('drops extension blob-script addListener noise (KCD-Z7)', () => {
	expect(
		matchesIgnoreError(
			"Cannot read properties of undefined (reading 'addListener')",
		),
	).toBe(false)

	expect(
		isInjectedBlobAddListenerError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value:
							"Cannot read properties of undefined (reading 'addListener')",
						stacktrace: {
							frames: [
								{
									filename:
										'blob:https://kentcdodds.com/28507230-8ee6-4834-abc8-6d4c103e04f1',
								},
								{
									filename:
										'blob:https://kentcdodds.com/28507230-8ee6-4834-abc8-6d4c103e04f1',
								},
							],
						},
					},
				],
			},
		}),
	).toBe(true)

	expect(
		isInjectedBlobAddListenerError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value:
							"Cannot read properties of undefined (reading 'addListener')",
						stacktrace: {
							frames: [{ filename: '/assets/app-abc123.js' }],
						},
					},
				],
			},
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent({
			exception: {
				values: [
					{
						type: 'TypeError',
						value:
							"Cannot read properties of undefined (reading 'addListener')",
						stacktrace: {
							frames: [
								{
									filename:
										'blob:https://kentcdodds.com/28507230-8ee6-4834-abc8-6d4c103e04f1',
								},
							],
						},
					},
				],
			},
		}),
	).toBe(true)

	const blobStackError = new Error(
		"Cannot read properties of undefined (reading 'addListener')",
	)
	blobStackError.stack =
		"TypeError: Cannot read properties of undefined (reading 'addListener')\n    at blob:https://kentcdodds.com/28507230-8ee6-4834-abc8-6d4c103e04f1:14:11\n    at new s.bm (blob:https://kentcdodds.com/28507230-8ee6-4834-abc8-6d4c103e04f1:12:19003)"

	expect(
		isInjectedBlobAddListenerError(
			{
				exception: {
					values: [
						{
							type: 'TypeError',
							value:
								"Cannot read properties of undefined (reading 'addListener')",
						},
					],
				},
			},
			{ originalException: blobStackError },
		),
	).toBe(true)
})

test('drops injected HTMLInputElement.onchange location noise (KCD-109)', () => {
	const injectedEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: "Cannot read properties of undefined (reading 'location')",
					stacktrace: {
						frames: [
							{
								filename: 'https://kentcdodds.com/',
								absPath: 'https://kentcdodds.com/',
								function: 'HTMLInputElement.onchange',
								inApp: true,
							},
							{
								filename: 'https://kentcdodds.com/',
								absPath: 'https://kentcdodds.com/',
								function: null,
								inApp: true,
							},
						],
					},
				},
			],
		},
	}

	expect(isInjectedInputOnchangeLocationError(injectedEvent)).toBe(true)
	expect(shouldDropSentryEvent(injectedEvent)).toBe(true)

	// App bundle stacks that read `.location` must still alert.
	expect(
		isInjectedInputOnchangeLocationError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: "Cannot read properties of undefined (reading 'location')",
						stacktrace: {
							frames: [
								{
									filename: '/assets/root-j32IyX5o.js',
									function: 'HTMLInputElement.onchange',
									inApp: true,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	// HTML-document stacks without the native onchange frame are not enough.
	expect(
		isInjectedInputOnchangeLocationError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: "Cannot read properties of undefined (reading 'location')",
						stacktrace: {
							frames: [
								{
									filename: 'https://kentcdodds.com/',
									function: 'anonymous',
									inApp: true,
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	// Message alone (no frames) must not drop.
	expect(
		isInjectedInputOnchangeLocationError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: "Cannot read properties of undefined (reading 'location')",
					},
				],
			},
		}),
	).toBe(false)
})

test('drops injected userscript Illegal invocation noise (KCD-10Q)', () => {
	const userscriptFilename =
		'userscript:GM-https://web.whatsapp.com//Fix web WhatsApp Notifications'
	const userscriptEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Illegal invocation',
					stacktrace: {
						frames: [
							{
								filename: userscriptFilename,
								absPath: userscriptFilename,
								inApp: true,
							},
							{
								filename: userscriptFilename,
								absPath: userscriptFilename,
								inApp: true,
							},
							{
								filename: userscriptFilename,
								absPath: userscriptFilename,
								inApp: true,
							},
							{
								filename:
									'../../../../../node_modules/@sentry/browser/build/npm/esm/prod/integrations/browserapierrors.js',
								absPath:
									'https://kentcdodds.com/node_modules/@sentry/browser/build/npm/esm/prod/integrations/browserapierrors.js',
								function: 'Proxy.<anonymous>',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}

	expect(isInjectedUserscriptNoise(userscriptEvent)).toBe(true)
	expect(shouldDropSentryEvent(userscriptEvent)).toBe(true)
	// denyUrls must not list userscript: — last-frame semantics would drop
	// mixed first-party stacks before beforeSend exclusivity runs.
	expect(matchesDenyUrl(userscriptFilename)).toBe(false)
	// Do not broadly ignore Illegal invocation — only the userscript signature.
	expect(matchesIgnoreError('Illegal invocation')).toBe(false)

	const userscriptOnlyStackError = new Error('Illegal invocation')
	userscriptOnlyStackError.stack = `TypeError: Illegal invocation
    at ${userscriptFilename}:238:3
    at ${userscriptFilename}:233:3
    at Proxy.<anonymous> (https://kentcdodds.com/node_modules/@sentry/browser/build/npm/esm/prod/integrations/browserapierrors.js:95:21)`
	// Userscript is not a broad isBrowserExtensionError match (would drop mixed
	// stacks); exclusivity lives in isInjectedUserscriptNoise.
	expect(isBrowserExtensionError(userscriptOnlyStackError)).toBe(false)
	expect(
		isInjectedUserscriptNoise(userscriptEvent, {
			originalException: userscriptOnlyStackError,
		}),
	).toBe(true)
	expect(
		shouldDropSentryEvent(userscriptEvent, {
			originalException: userscriptOnlyStackError,
		}),
	).toBe(true)
	// Error.stack exclusivity when Sentry omitted event frames.
	expect(
		isInjectedUserscriptNoise(
			{
				exception: {
					values: [{ type: 'TypeError', value: 'Illegal invocation' }],
				},
			},
			{ originalException: userscriptOnlyStackError },
		),
	).toBe(true)

	// Production beforeSend (pre-sourcemap): Sentry wrapper is a bundled
	// /assets/ URL with Proxy.<anonymous>, not an @sentry/ path.
	const productionBundledSentryEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Illegal invocation',
					stacktrace: {
						frames: [
							{
								filename: userscriptFilename,
								abs_path: userscriptFilename,
								inApp: true,
							},
							{
								filename: userscriptFilename,
								abs_path: userscriptFilename,
								inApp: true,
							},
							{
								filename: '/assets/monitoring.client-WofqKXz_.js',
								abs_path:
									'https://kentcdodds.com/assets/monitoring.client-WofqKXz_.js',
								function: 'Proxy.<anonymous>',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedUserscriptNoise(productionBundledSentryEvent)).toBe(true)
	expect(shouldDropSentryEvent(productionBundledSentryEvent)).toBe(true)

	// Native / anonymous frames under Illegal invocation are companions, not
	// first-party app code — still drop when a userscript frame is present.
	const userscriptWithNativeFrameEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Illegal invocation',
					stacktrace: {
						frames: [
							{
								filename: '[native code]',
								function: 'HTMLElement.click',
								inApp: false,
							},
							{
								filename: userscriptFilename,
								absPath: userscriptFilename,
								inApp: true,
							},
							{
								filename: '<anonymous>',
								function: null,
								inApp: true,
							},
							{
								filename: '/assets/monitoring.client-WofqKXz_.js',
								function: 'Proxy.<anonymous>',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedUserscriptNoise(userscriptWithNativeFrameEvent)).toBe(true)
	expect(shouldDropSentryEvent(userscriptWithNativeFrameEvent)).toBe(true)

	const productionBundledStackError = new Error('Illegal invocation')
	productionBundledStackError.stack = `TypeError: Illegal invocation
    at ${userscriptFilename}:238:3
    at Proxy.<anonymous> (https://kentcdodds.com/assets/chunk-LFPYN7LY-7E_DIvSm.js:1:1)`
	expect(
		isInjectedUserscriptNoise(
			{
				exception: {
					values: [{ type: 'TypeError', value: 'Illegal invocation' }],
				},
			},
			{ originalException: productionBundledStackError },
		),
	).toBe(true)

	// Error.stack with userscript + anonymous *function* on an /assets/ file
	// must still alert (not treat "anonymous" as a location companion).
	const mixedAnonymousFnOnAssetsStack = new Error('Illegal invocation')
	mixedAnonymousFnOnAssetsStack.stack = `TypeError: Illegal invocation
    at ${userscriptFilename}:238:3
    at <anonymous> (https://kentcdodds.com/assets/entry.client-AbCd1234.js:1:1)`
	expect(
		isInjectedUserscriptNoise(
			{
				exception: {
					values: [{ type: 'TypeError', value: 'Illegal invocation' }],
				},
			},
			{ originalException: mixedAnonymousFnOnAssetsStack },
		),
	).toBe(false)
	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [{ type: 'TypeError', value: 'Illegal invocation' }],
				},
			},
			{ originalException: mixedAnonymousFnOnAssetsStack },
		),
	).toBe(false)

	// Mixed stack with a first-party /assets/ frame must still alert.
	const mixedFirstPartyEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Illegal invocation',
					stacktrace: {
						frames: [
							{
								filename: userscriptFilename,
								absPath: userscriptFilename,
								inApp: true,
							},
							{
								filename: '/assets/entry.client-AbCd1234.js',
								function: 'handleClick',
								inApp: true,
							},
							{
								filename:
									'../../../../../node_modules/@sentry/browser/build/npm/esm/prod/integrations/browserapierrors.js',
								function: 'Proxy.<anonymous>',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedUserscriptNoise(mixedFirstPartyEvent)).toBe(false)
	expect(shouldDropSentryEvent(mixedFirstPartyEvent)).toBe(false)

	// Mixed event + originalException whose stack also mentions userscript must
	// still alert (must not early-drop via isBrowserExtensionError).
	const mixedOriginalException = new Error('Illegal invocation')
	mixedOriginalException.stack = `TypeError: Illegal invocation
    at ${userscriptFilename}:238:3
    at handleClick (/assets/entry.client-AbCd1234.js:1:1)
    at Proxy.<anonymous> (https://kentcdodds.com/node_modules/@sentry/browser/build/npm/esm/prod/integrations/browserapierrors.js:95:21)`
	expect(isBrowserExtensionError(mixedOriginalException)).toBe(false)
	expect(
		shouldDropSentryEvent(mixedFirstPartyEvent, {
			originalException: mixedOriginalException,
		}),
	).toBe(false)

	// Plain Illegal invocation with first-party frames (no userscript) must alert.
	const plainIllegalInvocationEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Illegal invocation',
					stacktrace: {
						frames: [
							{
								filename: '/assets/root-j32IyX5o.js',
								function: 'callNativeApi',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedUserscriptNoise(plainIllegalInvocationEvent)).toBe(false)
	expect(shouldDropSentryEvent(plainIllegalInvocationEvent)).toBe(false)

	// Message alone / no frames — not enough.
	expect(
		isInjectedUserscriptNoise({
			exception: {
				values: [{ type: 'TypeError', value: 'Illegal invocation' }],
			},
		}),
	).toBe(false)
})

test('drops Obscura headless-browser stack frames (KCD-10M)', () => {
	const obscuraEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'e.formData is not a function',
					stacktrace: {
						frames: [
							{
								filename: '<obscura:bootstrap>',
								function: 'HTMLFormElement.requestSubmit',
								inApp: false,
							},
							{
								filename: '<eval>',
								function: 'createRequestInit',
								inApp: false,
							},
							{
								filename:
									'../../../../../node_modules/react-router/dist/development/chunk.mjs',
								function: 'fetchAndDecodeViaTurboStream',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}

	expect(isObscuraHeadlessBrowserNoise(obscuraEvent)).toBe(true)
	expect(shouldDropSentryEvent(obscuraEvent)).toBe(true)
	// Do not broadly ignore the formData message — only the Obscura signature.
	expect(matchesIgnoreError('e.formData is not a function')).toBe(false)
	expect(matchesIgnoreError('formData is not a function')).toBe(false)

	// absPath fallback when filename is missing.
	expect(
		isObscuraHeadlessBrowserNoise({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: 'e.formData is not a function',
						stacktrace: {
							frames: [{ absPath: '<obscura:bootstrap>' }],
						},
					},
				],
			},
		}),
	).toBe(true)

	// Ordinary app errors without Obscura frames must still alert — including
	// a formData TypeError from real browser / app code.
	const ordinaryFormDataEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'e.formData is not a function',
					stacktrace: {
						frames: [
							{
								filename: '/assets/entry.client-AbCd1234.js',
								function: 'createRequestInit',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isObscuraHeadlessBrowserNoise(ordinaryFormDataEvent)).toBe(false)
	expect(shouldDropSentryEvent(ordinaryFormDataEvent)).toBe(false)

	const ordinaryAppError = {
		exception: {
			values: [
				{
					type: 'Error',
					value: 'Real app bug',
					stacktrace: {
						frames: [
							{
								filename: '/app/routes/subscribe.tsx',
								function: 'SubscribeScreen',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isObscuraHeadlessBrowserNoise(ordinaryAppError)).toBe(false)
	expect(shouldDropSentryEvent(ordinaryAppError)).toBe(false)

	// Message alone / no frames — not enough.
	expect(
		isObscuraHeadlessBrowserNoise({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: 'e.formData is not a function',
					},
				],
			},
		}),
	).toBe(false)
})

test('drops injected Object.postUserData Failed to fetch noise (KCD-10A)', () => {
	const injectedEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
					stacktrace: {
						frames: [
							{
								filename: '/blog/aha-programming',
								absPath: 'https://kentcdodds.com/blog/aha-programming',
								function: 'e',
								inApp: true,
							},
							{
								filename: '<anonymous>',
								absPath: '<anonymous>',
								function: null,
								inApp: true,
							},
							{
								filename: '<anonymous>',
								absPath: '<anonymous>',
								function: 'Object.init',
								inApp: true,
							},
							{
								filename: '<anonymous>',
								absPath: '<anonymous>',
								function: 'Object.postUserData',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}

	expect(isInjectedPostUserDataFetchError(injectedEvent)).toBe(true)
	expect(shouldDropSentryEvent(injectedEvent)).toBe(true)

	// Generic Failed to fetch without postUserData must still alert.
	const genericFetchEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
					stacktrace: {
						frames: [
							{
								filename: '/blog/aha-programming',
								function: 'anonymous',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedPostUserDataFetchError(genericFetchEvent)).toBe(false)
	expect(shouldDropSentryEvent(genericFetchEvent)).toBe(false)

	// React Router SPA-nav / fetcher Failed to fetch is not injected postUserData
	// noise (KCD-10A), but beforeSend drops it via the RR data-network safety net
	// (KCD-10H/KCD-10N) when RR names or `.data`/`__manifest` evidence is present.
	const reactRouterFetchEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (kentcdodds.com)',
					stacktrace: {
						frames: [
							{
								filename:
									'../../../../../node_modules/react-router/dist/development/chunk.mjs',
								function: 'fetchAndDecodeViaTurboStream',
								inApp: false,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedPostUserDataFetchError(reactRouterFetchEvent)).toBe(false)
	expect(isReactRouterClientDataNetworkErrorEvent(reactRouterFetchEvent)).toBe(
		true,
	)
	expect(shouldDropSentryEvent(reactRouterFetchEvent)).toBe(true)

	// First-party /assets/ stacks must still alert even with postUserData.
	const firstPartyPostUserDataEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
					stacktrace: {
						frames: [
							{
								filename: '/assets/root-j32IyX5o.js',
								function: 'Object.postUserData',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedPostUserDataFetchError(firstPartyPostUserDataEvent)).toBe(
		false,
	)
	expect(shouldDropSentryEvent(firstPartyPostUserDataEvent)).toBe(false)

	// Message alone (no frames) must not drop.
	const messageOnlyFetchEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
				},
			],
		},
	}
	expect(isInjectedPostUserDataFetchError(messageOnlyFetchEvent)).toBe(false)
	expect(shouldDropSentryEvent(messageOnlyFetchEvent)).toBe(false)
})

test('drops injected reader.self magicRPC Failed to fetch noise (KCD-10P)', () => {
	const injectedEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (reader.self)',
					stacktrace: {
						frames: [
							{
								filename: 'app/utils/react-router-data-protocol-network.ts',
								function: 'target.fetch',
								inApp: true,
							},
							{
								filename: '@sentry/core/instrument/fetch.js',
								function: 'Instrumented.fetch',
								inApp: false,
							},
							{
								filename: '<anonymous>',
								absPath: '<anonymous>',
								function: 'magicRPC',
								inApp: true,
							},
							{
								filename: '<anonymous>',
								absPath: '<anonymous>',
								function: null,
								inApp: true,
							},
							{
								filename: '<anonymous>',
								absPath: '<anonymous>',
								function: 'handlePageLoad',
								inApp: true,
							},
							{
								filename: '@sentry/browser/helpers.js',
								function: 'sentryWrapped',
								inApp: false,
							},
						],
					},
				},
			],
		},
		breadcrumbs: [
			{
				category: 'fetch',
				level: 'info',
				data: {
					method: 'GET',
					url: 'https://kentcdodds.com/__manifest?paths=%2Fblog&version=abc',
					status_code: 200,
				},
			},
			{
				category: 'fetch',
				level: 'error',
				data: {
					method: 'POST',
					url: 'https://reader.self',
				},
			},
		],
	}

	expect(isInjectedReaderSelfFetchError(injectedEvent)).toBe(true)
	expect(shouldDropSentryEvent(injectedEvent)).toBe(true)

	// Breadcrumb host alone (no message suffix) still drops with magicRPC.
	const breadcrumbOnlyHost = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
					stacktrace: {
						frames: [
							{
								filename: '<anonymous>',
								function: 'magicRPC',
								inApp: true,
							},
						],
					},
				},
			],
		},
		breadcrumbs: [
			{
				category: 'fetch',
				level: 'error',
				data: { method: 'POST', url: 'https://reader.self/rpc' },
			},
		],
	}
	expect(isInjectedReaderSelfFetchError(breadcrumbOnlyHost)).toBe(true)
	expect(shouldDropSentryEvent(breadcrumbOnlyHost)).toBe(true)

	// Plain Failed to fetch without reader.self / magicRPC must still alert.
	const plainFetchEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
					stacktrace: {
						frames: [
							{
								filename: '<anonymous>',
								function: 'anonymous',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedReaderSelfFetchError(plainFetchEvent)).toBe(false)
	expect(shouldDropSentryEvent(plainFetchEvent)).toBe(false)

	// First-party host suffix is not reader.self noise.
	const kentHostFetchEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (kentcdodds.com)',
					stacktrace: {
						frames: [
							{
								filename: '<anonymous>',
								function: 'magicRPC',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedReaderSelfFetchError(kentHostFetchEvent)).toBe(false)

	// reader.self-like message on a non-TypeError must not drop via this filter.
	const nonTypeErrorEvent = {
		exception: {
			values: [
				{
					type: 'Error',
					value: 'Failed to fetch (reader.self)',
					stacktrace: {
						frames: [
							{
								filename: '<anonymous>',
								function: 'magicRPC',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedReaderSelfFetchError(nonTypeErrorEvent)).toBe(false)
	expect(shouldDropSentryEvent(nonTypeErrorEvent)).toBe(false)

	// Real `.data` failure must flow to existing RR data-network logic, not
	// this injected-reader filter (even if a stale magicRPC frame appears).
	const dataProtocolEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (kentcdodds.com)',
					stacktrace: {
						frames: [
							{
								filename:
									'../../../../../node_modules/react-router/dist/development/chunk.mjs',
								function: 'fetchAndDecodeViaTurboStream',
								inApp: false,
							},
						],
					},
				},
			],
		},
		breadcrumbs: [
			{
				category: 'fetch',
				level: 'error',
				data: {
					method: 'GET',
					url: 'https://kentcdodds.com/blog/the-testing-trophy.data',
				},
			},
		],
	}
	expect(isInjectedReaderSelfFetchError(dataProtocolEvent)).toBe(false)
	expect(isReactRouterClientDataNetworkErrorEvent(dataProtocolEvent)).toBe(true)
	expect(shouldDropSentryEvent(dataProtocolEvent)).toBe(true)

	// reader.self message without magicRPC when frames exist must not drop.
	const readerSelfWithoutMagicRpc = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (reader.self)',
					stacktrace: {
						frames: [
							{
								filename: '/assets/root-j32IyX5o.js',
								function: 'loadBlog',
								inApp: true,
							},
						],
					},
				},
			],
		},
	}
	expect(isInjectedReaderSelfFetchError(readerSelfWithoutMagicRpc)).toBe(false)
	expect(shouldDropSentryEvent(readerSelfWithoutMagicRpc)).toBe(false)

	// Leftover reader.self breadcrumb must not drop a frameless first-party
	// Failed to fetch whose message names a different host (Devin on KCD-10P).
	const firstPartyWithStaleReaderBreadcrumb = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (kentcdodds.com)',
				},
			],
		},
		breadcrumbs: [
			{
				category: 'fetch',
				level: 'error',
				data: { method: 'POST', url: 'https://reader.self' },
			},
		],
	}
	expect(
		isInjectedReaderSelfFetchError(firstPartyWithStaleReaderBreadcrumb),
	).toBe(false)
	expect(shouldDropSentryEvent(firstPartyWithStaleReaderBreadcrumb)).toBe(false)

	// Breadcrumb-only host without magicRPC frames must not drop.
	const breadcrumbWithoutMagicRpc = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
				},
			],
		},
		breadcrumbs: [
			{
				category: 'fetch',
				level: 'error',
				data: { method: 'POST', url: 'https://reader.self' },
			},
		],
	}
	expect(isInjectedReaderSelfFetchError(breadcrumbWithoutMagicRpc)).toBe(false)
	expect(shouldDropSentryEvent(breadcrumbWithoutMagicRpc)).toBe(false)
})

test('keeps Module load timeout filter (KCD-ZS / KCD-ZT)', () => {
	expect(matchesIgnoreError('Module load timeout: m_1001')).toBe(true)
	expect(matchesIgnoreError('Module load timeout: m_1004')).toBe(true)
})

test('does not broadly ignore generic Failed to fetch', () => {
	expect(matchesIgnoreError('Failed to fetch (kentcdodds.com)')).toBe(false)
	expect(matchesIgnoreError('Load failed')).toBe(false)
	expect(
		matchesIgnoreError('NetworkError when attempting to fetch resource.'),
	).toBe(false)
})

test('detects React Router SPA-nav browser network TypeErrors (KCD-10B)', () => {
	const spaNavError = new TypeError('Failed to fetch (kentcdodds.com)')
	spaNavError.stack = `TypeError: Failed to fetch (kentcdodds.com)
    at fetchAndApplyManifestPatches (react-router/dist/chunk.js:1:1)
    at discoverRoutes (react-router/dist/chunk.js:1:1)`
	expect(isReactRouterSpaNavNetworkError(spaNavError)).toBe(true)

	const safariLoadFailed = new TypeError('Load failed (kentcdodds.com)')
	safariLoadFailed.stack = `TypeError: Load failed (kentcdodds.com)
    at fetchAndDecodeViaTurboStream (react-router/dist/chunk.js:1:1)`
	expect(isReactRouterSpaNavNetworkError(safariLoadFailed)).toBe(true)

	const firefoxNetworkError = new TypeError(
		'NetworkError when attempting to fetch resource.',
	)
	firefoxNetworkError.stack = `TypeError: NetworkError when attempting to fetch resource.
    at fetchAndDecodeViaTurboStream (react-router/dist/chunk.js:1:1)`
	expect(isReactRouterSpaNavNetworkError(firefoxNetworkError)).toBe(true)

	// Same message without a React Router SPA-nav stack must not match.
	const bareFetch = new TypeError('Failed to fetch')
	bareFetch.stack = `TypeError: Failed to fetch\n    at doStuff (app.js:1:1)`
	expect(isReactRouterSpaNavNetworkError(bareFetch)).toBe(false)

	// Non-TypeError must not match.
	const plainError = new Error('Failed to fetch')
	plainError.stack = `Error: Failed to fetch\n    at fetchAndDecodeViaTurboStream (x:1:1)`
	expect(isReactRouterSpaNavNetworkError(plainError)).toBe(false)

	expect(isReactRouterSpaNavNetworkError('Failed to fetch')).toBe(false)

	// Fetcher-action stacks share turbo-stream frames but are not SPA nav —
	// hard-reload must not run for best-effort cookie POSTs (KCD-10H).
	const fetcherActionError = new TypeError('Failed to fetch (kentcdodds.com)')
	fetcherActionError.stack = `TypeError: Failed to fetch (kentcdodds.com)
    at fetchAndDecodeViaTurboStream (react-router/dist/chunk.js:1:1)
    at singleFetchActionStrategy (react-router/dist/chunk.js:1:1)
    at handleFetcherAction (react-router/dist/chunk.js:1:1)`
	expect(isReactRouterSpaNavNetworkError(fetcherActionError)).toBe(false)
})

test('detects SPA-nav network TypeErrors from minified stacks via .data evidence (KCD-10N)', () => {
	resetFailedDataProtocolNetworkFetchForTests()
	// Production Vite mangles fetchAndDecodeViaTurboStream → yl; Error.stack
	// and beforeSend frames never see the RR name (sourcemaps are server-side).
	const minifiedSpaNav = new TypeError('Failed to fetch (kentcdodds.com)')
	minifiedSpaNav.stack = `TypeError: Failed to fetch (kentcdodds.com)
    at yl (https://kentcdodds.com/assets/chunk-LFPYN7LY-7E_DIvSm.js:1:1)
    at https://kentcdodds.com/assets/monitoring.client-WofqKXz_.js:16:1`
	expect(isReactRouterSpaNavNetworkError(minifiedSpaNav)).toBe(false)

	noteFailedDataProtocolNetworkFetch(
		'https://kentcdodds.com/blog/fix-the-slow-render-before-you-fix-the-re-render.data',
		'GET',
	)
	expect(isReactRouterSpaNavNetworkError(minifiedSpaNav)).toBe(true)

	resetFailedDataProtocolNetworkFetchForTests()
	const failedDataBreadcrumb = {
		category: 'fetch',
		level: 'error',
		data: {
			method: 'GET',
			url: 'https://kentcdodds.com/blog/fix-the-slow-render-before-you-fix-the-re-render.data',
		},
	}
	expect(
		isReactRouterSpaNavNetworkError(minifiedSpaNav, [failedDataBreadcrumb]),
	).toBe(true)

	// Successful .data crumbs (status_code present) are not network-layer failures.
	expect(
		isReactRouterSpaNavNetworkError(minifiedSpaNav, [
			{
				category: 'fetch',
				level: 'info',
				data: {
					method: 'GET',
					status_code: 200,
					url: 'https://kentcdodds.com/blog/foo.data',
				},
			},
		]),
	).toBe(false)

	// Non-GET .data failures are fetcher actions — no hard-reload (KCD-10H).
	resetFailedDataProtocolNetworkFetchForTests()
	noteFailedDataProtocolNetworkFetch(
		'https://kentcdodds.com/resources/promotification.data',
		'POST',
	)
	expect(isReactRouterSpaNavNetworkError(minifiedSpaNav)).toBe(false)
	expect(
		isReactRouterSpaNavNetworkError(minifiedSpaNav, [
			{
				category: 'fetch',
				level: 'error',
				data: {
					method: 'POST',
					url: 'https://kentcdodds.com/resources/promotification.data',
				},
			},
		]),
	).toBe(false)

	resetFailedDataProtocolNetworkFetchForTests()
	// First-party Failed to fetch without data-protocol evidence still alerts.
	const firstParty = new TypeError('Failed to fetch')
	firstParty.stack = `TypeError: Failed to fetch\n    at doStuff (/assets/app.js:1:1)`
	expect(isReactRouterSpaNavNetworkError(firstParty)).toBe(false)
})

test('drops React Router client data-network TypeErrors via beforeSend frames (KCD-10H)', () => {
	// Unminified / sourcemapped RR names (dev stacks, or post-upload Sentry UI).
	const fetcherEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (kentcdodds.com)',
					stacktrace: {
						frames: [
							{ function: 'handleFetcherAction', filename: 'chunk.js' },
							{
								function: 'fetchAndDecodeViaTurboStream',
								filename:
									'../../../../../node_modules/react-router/dist/development/chunk-LFPYN7LY.mjs',
							},
						],
					},
				},
			],
		},
	}
	expect(isReactRouterClientDataNetworkErrorEvent(fetcherEvent)).toBe(true)
	expect(shouldDropSentryEvent(fetcherEvent)).toBe(true)

	const spaNavEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
					stacktrace: {
						frames: [
							{
								function: 'fetchAndApplyManifestPatches',
								filename: 'react-router/dist/chunk.js',
							},
						],
					},
				},
			],
		},
	}
	expect(isReactRouterClientDataNetworkErrorEvent(spaNavEvent)).toBe(true)
	expect(shouldDropSentryEvent(spaNavEvent)).toBe(true)

	// Message alone (no RR frames / data-protocol evidence) must still alert.
	const bareEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (kentcdodds.com)',
					stacktrace: {
						frames: [{ function: 'doStuff', filename: '/assets/app.js' }],
					},
				},
			],
		},
	}
	expect(isReactRouterClientDataNetworkErrorEvent(bareEvent)).toBe(false)
	expect(shouldDropSentryEvent(bareEvent)).toBe(false)
})

test('drops minified SPA-nav Failed to fetch via .data breadcrumb (KCD-10N)', () => {
	resetFailedDataProtocolNetworkFetchForTests()
	const nowSec = Date.now() / 1000
	// beforeSend runs in the browser on minified frames (function: yl / ?);
	// Sentry restores names only after upload. Match the KCD-10N breadcrumb.
	const minifiedEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (kentcdodds.com)',
					stacktrace: {
						frames: [
							{
								function: 'yl',
								filename: '/assets/chunk-LFPYN7LY-7E_DIvSm.js',
								inApp: false,
							},
							{
								function: '?',
								filename: '/assets/monitoring.client-WofqKXz_.js',
								inApp: false,
							},
						],
					},
				},
			],
		},
		breadcrumbs: [
			{
				category: 'fetch',
				level: 'info',
				timestamp: nowSec - 1,
				data: {
					method: 'GET',
					status_code: 200,
					url: 'https://kentcdodds.com/blog/fix-the-slow-render-before-you-fix-the-re-render.data',
				},
			},
			{
				category: 'fetch',
				level: 'error',
				timestamp: nowSec,
				data: {
					method: 'GET',
					url: 'https://kentcdodds.com/blog/fix-the-slow-render-before-you-fix-the-re-render.data',
				},
			},
		],
	}
	expect(isReactRouterClientDataNetworkErrorEvent(minifiedEvent)).toBe(true)
	expect(shouldDropSentryEvent(minifiedEvent)).toBe(true)

	// Fetcher-action POST .data failures are also dropped from Sentry (noise),
	// even though hard-reload stays off for them.
	const fetcherPostEvent = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch (kentcdodds.com)',
					stacktrace: {
						frames: [{ function: 'yl', filename: '/assets/chunk-LFPYN7LY.js' }],
					},
				},
			],
		},
		breadcrumbs: [
			{
				category: 'fetch',
				level: 'error',
				data: {
					method: 'POST',
					url: 'https://kentcdodds.com/resources/promotification.data',
				},
			},
		],
	}
	expect(isReactRouterClientDataNetworkErrorEvent(fetcherPostEvent)).toBe(true)
	expect(shouldDropSentryEvent(fetcherPostEvent)).toBe(true)

	// Minified stack + no data-protocol breadcrumb / tracker: still alert.
	const firstPartyMinified = {
		exception: {
			values: [
				{
					type: 'TypeError',
					value: 'Failed to fetch',
					stacktrace: {
						frames: [
							{ function: 'a', filename: '/assets/app.js', inApp: true },
						],
					},
				},
			],
		},
		breadcrumbs: [
			{
				category: 'fetch',
				level: 'error',
				data: {
					method: 'GET',
					url: 'https://kentcdodds.com/api/custom',
				},
			},
		],
	}
	expect(isReactRouterClientDataNetworkErrorEvent(firstPartyMinified)).toBe(
		false,
	)
	expect(shouldDropSentryEvent(firstPartyMinified)).toBe(false)
})

test('filters Cloudflare edge RouteErrorResponse HTML (KCD-VH family)', () => {
	const badGatewayHtml = `<!DOCTYPE html><html><head><title>kentcdodds.com | 502: Bad gateway</title></head><body>Ray ID: abc123 cloudflare</body></html>`
	const timeoutHtml = `<!DOCTYPE html><html><head><title>kentcdodds.com | 524: A timeout occurred</title></head><body>Cloudflare Ray ID: xyz</body></html>`

	expect(isCloudflareEdgeErrorHtml(badGatewayHtml)).toBe(true)
	expect(isCloudflareEdgeErrorHtml(timeoutHtml)).toBe(true)
	expect(isCloudflareEdgeErrorHtml('<title>App Error</title>')).toBe(false)

	expect(
		isCloudflareEdgeRouteError({
			status: 502,
			statusText: '',
			data: badGatewayHtml,
		}),
	).toBe(true)
	expect(
		isCloudflareEdgeRouteError({
			status: 503,
			statusText: '',
			data: '',
		}),
	).toBe(true)
	expect(
		isCloudflareEdgeRouteError({
			status: 502,
			statusText: '',
			data: 'Failed to proxy request to Sentry',
		}),
	).toBe(false)
	expect(
		isCloudflareEdgeRouteError({
			status: 503,
			statusText: '',
			data: { error: 'Search temporarily unavailable' },
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent({
			exception: {
				values: [{ type: 'RouteErrorResponse', value: '502 Route Error' }],
			},
			extra: {
				route_error_response: {
					status: 502,
					statusText: '',
					data: badGatewayHtml,
				},
			},
		}),
	).toBe(true)
})

test('filters React Router manifest-patch edge HTTP status errors (KCD-ZH/YD/YF)', () => {
	const original = new Error('502 ')
	original.stack =
		'Error: 502 \n    at fetchAndApplyManifestPatches (react-router/dist/chunk.js:1:1)'

	expect(
		isReactRouterEdgeHttpStatusError(
			{
				exception: {
					values: [
						{
							type: 'Error',
							value: '502 ',
							stacktrace: {
								frames: [
									{
										filename:
											'../../../node_modules/react-router/dist/development/chunk.mjs',
										function: 'fetchAndApplyManifestPatches',
									},
								],
							},
						},
					],
				},
			},
			{ originalException: original },
		),
	).toBe(true)

	expect(
		isReactRouterEdgeHttpStatusError({
			exception: {
				values: [
					{
						type: 'Error',
						value: '502 ',
						stacktrace: {
							frames: [
								{ filename: '/app/routes/blog.tsx', function: 'loader' },
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'Error',
							value: '503 ',
							stacktrace: {
								frames: [
									{
										filename: 'react-router/dist/chunk.mjs',
										function: 'fetchAndApplyManifestPatches',
									},
								],
							},
						},
					],
				},
			},
			{
				originalException: Object.assign(new Error('503 '), {
					stack: 'Error: 503 \n    at fetchAndApplyManifestPatches (x:1:1)',
				}),
			},
		),
	).toBe(true)
})

test('filters React Router turbo-stream decode noise with protocol evidence (KCD-XF family)', () => {
	expect(matchesIgnoreError('Unable to decode turbo-stream response')).toBe(
		false,
	)

	expect(
		isReactRouterDataProtocolNoise({
			exception: {
				values: [
					{
						type: 'Error',
						value: 'Unable to decode turbo-stream response',
						stacktrace: {
							frames: [
								{
									filename:
										'../../../node_modules/react-router/dist/development/chunk-LFPYN7LY.mjs',
									function: 'fetchAndDecodeViaTurboStream',
								},
							],
						},
					},
				],
			},
		}),
	).toBe(true)

	expect(
		isReactRouterDataProtocolNoise({
			exception: {
				values: [
					{ type: 'Error', value: 'Unable to decode turbo-stream response' },
				],
			},
			breadcrumbs: [
				{
					category: 'fetch',
					data: { url: 'https://kentcdodds.com/_root.data' },
				},
			],
		}),
	).toBe(true)

	expect(
		isReactRouterDataProtocolNoise({
			exception: {
				values: [
					{ type: 'Error', value: 'Unable to decode turbo-stream response' },
				],
			},
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent({
			exception: {
				values: [
					{
						type: 'Error',
						value: 'Unable to decode turbo-stream response',
						stacktrace: {
							frames: [
								{
									filename: 'react-router/dist/chunk.mjs',
									function: 'fetchAndDecodeViaTurboStream',
								},
							],
						},
					},
				],
			},
		}),
	).toBe(true)
})

test('filters HTML-as-JSON manifest/data protocol noise (KCD-ZJ)', () => {
	const message = 'Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON'
	expect(matchesIgnoreError(message)).toBe(true)
	expect(
		isReactRouterDataProtocolNoise({
			exception: { values: [{ type: 'SyntaxError', value: message }] },
		}),
	).toBe(true)
})

test('filters Firefox HTML-document-as-script illegal character (KCD-105)', () => {
	const message = 'illegal character U+009E'
	expect(matchesIgnoreError(message)).toBe(false)
	expect(
		isHtmlDocumentScriptFilename('/blog/how-i-built-a-modern-website-in-2021'),
	).toBe(true)
	expect(
		isHtmlDocumentScriptFilename(
			'https://kentcdodds.com/assets/entry.client-abc123.js',
		),
	).toBe(false)

	const htmlDocumentEvent = {
		exception: {
			values: [
				{
					type: 'SyntaxError',
					value: message,
					stacktrace: {
						frames: [
							{
								filename: '/blog/how-i-built-a-modern-website-in-2021',
								absPath:
									'https://kentcdodds.com/blog/how-i-built-a-modern-website-in-2021',
								inApp: true,
								context: [
									[
										1,
										'<!DOCTYPE html><html lang="en"><head><meta name="viewport"',
									] as [number, string],
									[2, '// client hints check'] as [number, string],
								],
							},
						],
					},
				},
			],
		},
	}

	expect(isHtmlDocumentAsScriptNoise(htmlDocumentEvent)).toBe(true)
	expect(shouldDropSentryEvent(htmlDocumentEvent)).toBe(true)

	// Filename alone (no context) is enough when it is clearly an HTML route.
	expect(
		isHtmlDocumentAsScriptNoise({
			exception: {
				values: [
					{
						type: 'SyntaxError',
						value: 'illegal character U+009F',
						stacktrace: {
							frames: [
								{
									filename:
										'https://kentcdodds.com/blog/how-i-built-a-modern-website-in-2021',
								},
							],
						},
					},
				],
			},
		}),
	).toBe(true)

	// absPath fallback when filename is missing.
	expect(
		isHtmlDocumentAsScriptNoise({
			exception: {
				values: [
					{
						type: 'SyntaxError',
						value: message,
						stacktrace: {
							frames: [
								{
									absPath:
										'https://kentcdodds.com/blog/how-i-built-a-modern-website-in-2021',
								},
							],
						},
					},
				],
			},
		}),
	).toBe(true)

	// DOCTYPE context alone is enough even if filename looks like an asset.
	expect(
		isHtmlDocumentAsScriptNoise({
			exception: {
				values: [
					{
						type: 'SyntaxError',
						value: message,
						stacktrace: {
							frames: [
								{
									filename: '/assets/entry.client-abc123.js',
									context: [
										[1, '<!DOCTYPE html><html lang="en"><head>'] as [
											number,
											string,
										],
									],
								},
							],
						},
					},
				],
			},
		}),
	).toBe(true)

	// Real bundle SyntaxError with the same message must still alert.
	expect(
		isHtmlDocumentAsScriptNoise({
			exception: {
				values: [
					{
						type: 'SyntaxError',
						value: message,
						stacktrace: {
							frames: [
								{
									filename: '/assets/entry.client-abc123.js',
									function: 'moduleEvaluation',
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)

	// Message alone / no frames — not enough.
	expect(
		isHtmlDocumentAsScriptNoise({
			exception: {
				values: [{ type: 'SyntaxError', value: message }],
			},
		}),
	).toBe(false)

	// Non-SyntaxError must not match.
	expect(
		isHtmlDocumentAsScriptNoise({
			exception: {
				values: [
					{
						type: 'Error',
						value: message,
						stacktrace: {
							frames: [
								{ filename: '/blog/how-i-built-a-modern-website-in-2021' },
							],
						},
					},
				],
			},
		}),
	).toBe(false)
})

test('scopes Safari JSON pattern errors to manifest protocol (KCD-XG/X3)', () => {
	expect(
		matchesIgnoreError('The string did not match the expected pattern.'),
	).toBe(false)

	expect(
		isReactRouterDataProtocolNoise({
			exception: {
				values: [
					{
						type: 'SyntaxError',
						value: 'The string did not match the expected pattern.',
						stacktrace: {
							frames: [
								{
									filename:
										'../../../node_modules/react-router/dist/development/chunk-LFPYN7LY.mjs',
									function: 'fetchAndApplyManifestPatches',
								},
								{ filename: '[native code]', function: 'json' },
							],
						},
					},
				],
			},
		}),
	).toBe(true)

	expect(
		isReactRouterDataProtocolNoise({
			exception: {
				values: [
					{
						type: 'SyntaxError',
						value: 'The string did not match the expected pattern.',
					},
				],
			},
			breadcrumbs: [
				{
					category: 'fetch',
					data: {
						url: 'https://kentcdodds.com/__manifest?paths=%2Fblog%2FREADME&version=368d9afc',
					},
				},
			],
		}),
	).toBe(true)

	expect(
		isReactRouterDataProtocolNoise({
			exception: {
				values: [
					{
						type: 'SyntaxError',
						value: 'The string did not match the expected pattern.',
						stacktrace: {
							frames: [
								{ filename: '/app/routes/search.tsx', function: 'loader' },
							],
						},
					},
				],
			},
		}),
	).toBe(false)
})

test('detects browser extension stacks and denyUrls', () => {
	const extensionError = new Error('boom')
	extensionError.stack =
		'Error: boom\n    at chrome-extension://abc/content.js:1:1'
	expect(isBrowserExtensionError(extensionError)).toBe(true)
	expect(matchesDenyUrl('chrome-extension://abc/content.js')).toBe(true)
	expect(matchesDenyUrl('moz-extension://abc/content.js')).toBe(true)
	expect(matchesDenyUrl('userscript:GM-https://example.com//script')).toBe(
		false,
	)

	const anonymousScriptError = new Error('boom')
	anonymousScriptError.stack =
		'Error: boom\n    at anonymous scripts:1:1\n    at /app/routes/blog.tsx:10:2'
	expect(isBrowserExtensionError(anonymousScriptError)).toBe(false)
})

test('drops degraded UI performance noise and lookout/translate requests', () => {
	expect(
		isDegradedUiPerformanceEvent({ message: 'Degraded UI Performance' }),
	).toBe(true)
	expect(
		shouldDropSentryEvent({
			message: 'Degraded UI Performance',
		}),
	).toBe(true)
	expect(
		shouldDropSentryEvent({
			request: { url: 'https://kentcdodds.com/resources/lookout' },
		}),
	).toBe(true)
	expect(
		shouldDropSentryEvent({
			request: { url: 'https://translate-pa.googleapis.com/v1/translate' },
		}),
	).toBe(true)
	expect(
		shouldDropSentryEvent({
			message: 'Real app bug',
			request: { url: 'https://kentcdodds.com/blog' },
		}),
	).toBe(false)
})

test('filters page-translator call stack overflows with font breadcrumbs (KCD-QW)', () => {
	const translatorEvent = {
		exception: {
			values: [
				{
					type: 'RangeError',
					value: 'Maximum call stack size exceeded.',
					stacktrace: {
						frames: [{ filename: 'undefined' }],
					},
				},
			],
		},
		breadcrumbs: [
			{
				category: 'ui.click',
				message: 'ul > li > a > font > font',
			},
		],
	}

	expect(hasOnlyUnusableStackFrames(translatorEvent)).toBe(true)
	expect(
		isPageTranslatorCallStackOverflow(translatorEvent, {
			pageTranslated: false,
		}),
	).toBe(true)
	expect(
		shouldDropSentryEvent(translatorEvent, { pageTranslated: false }),
	).toBe(true)

	// Real app frames must still alert even if a translator mutated the DOM.
	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'RangeError',
							value: 'Maximum call stack size exceeded.',
							stacktrace: {
								frames: [{ filename: '/assets/entry.client.js' }],
							},
						},
					],
				},
				breadcrumbs: [
					{
						category: 'ui.click',
						message: 'ul > li > a > font > font',
					},
				],
			},
			{ pageTranslated: true },
		),
	).toBe(false)

	// Unattributed stack overflow without translator evidence stays reportable.
	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'RangeError',
							value: 'Maximum call stack size exceeded.',
							stacktrace: {
								frames: [{ filename: 'undefined' }],
							},
						},
					],
				},
			},
			{ pageTranslated: false },
		),
	).toBe(false)

	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'RangeError',
							value: 'Maximum call stack size exceeded.',
							stacktrace: {
								frames: [{ filename: 'undefined' }],
							},
						},
					],
				},
			},
			{ pageTranslated: true },
		),
	).toBe(true)

	expect(
		isHtmlPageTranslated({
			documentElement: { className: 'translated-ltr' },
		}),
	).toBe(true)
	expect(
		isHtmlPageTranslated({
			documentElement: { className: 'dark' },
		}),
	).toBe(false)
})

test('filters translator call stack overflows with HTML-document frames (KCD-108)', () => {
	// iOS Chrome Translate attributes minified React frames to the HTML
	// document URL instead of filename: "undefined" (KCD-108 / KCD-107 / KCD-106).
	const htmlDocumentTranslatorEvent = {
		exception: {
			values: [
				{
					type: 'RangeError',
					value: 'Maximum call stack size exceeded.',
					stacktrace: {
						frames: [
							{
								function: 'Hk',
								filename: 'https://kentcdodds.com/',
								inApp: true,
							},
							{
								function: 'Fk',
								filename: 'https://kentcdodds.com/',
								inApp: true,
							},
							{
								filename: 'https://kentcdodds.com/',
								inApp: true,
							},
						],
					},
				},
			],
		},
		breadcrumbs: [
			{
				category: 'ui.click',
				message: 'a.underline > font > font',
			},
			{
				category: 'ui.click',
				message: 'font > font',
			},
		],
	}

	expect(hasOnlyUnusableStackFrames(htmlDocumentTranslatorEvent)).toBe(false)
	expect(
		hasOnlyUnusableOrHtmlDocumentStackFrames(htmlDocumentTranslatorEvent),
	).toBe(true)
	expect(
		isPageTranslatorCallStackOverflow(htmlDocumentTranslatorEvent, {
			pageTranslated: false,
		}),
	).toBe(true)
	expect(
		shouldDropSentryEvent(htmlDocumentTranslatorEvent, {
			pageTranslated: false,
		}),
	).toBe(true)

	// Relative document paths (KCD-106) are the same class of noise.
	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'RangeError',
							value: 'Maximum call stack size exceeded.',
							stacktrace: {
								frames: [
									{ function: 'Fk', filename: '/clubs', inApp: true },
									{
										filename: 'https://kentcdodds.com/',
										absPath: 'https://kentcdodds.com/',
										inApp: true,
									},
								],
							},
						},
					],
				},
				breadcrumbs: [
					{
						category: 'ui.click',
						message: 'font > font',
					},
				],
			},
			{ pageTranslated: false },
		),
	).toBe(true)

	// HTML-document frames without translator evidence stay reportable.
	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'RangeError',
							value: 'Maximum call stack size exceeded.',
							stacktrace: {
								frames: [{ filename: 'https://kentcdodds.com/' }],
							},
						},
					],
				},
			},
			{ pageTranslated: false },
		),
	).toBe(false)

	// Real bundle frames must still alert even with translator breadcrumbs.
	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'RangeError',
							value: 'Maximum call stack size exceeded.',
							stacktrace: {
								frames: [
									{ filename: 'https://kentcdodds.com/' },
									{ filename: '/assets/entry.client-AbCd1234.js' },
								],
							},
						},
					],
				},
				breadcrumbs: [
					{
						category: 'ui.click',
						message: 'font > font',
					},
				],
			},
			{ pageTranslated: true },
		),
	).toBe(false)

	// Placeholder filename must not hide a real bundle URL in absPath.
	expect(
		hasOnlyUnusableOrHtmlDocumentStackFrames({
			exception: {
				values: [
					{
						type: 'RangeError',
						value: 'Maximum call stack size exceeded.',
						stacktrace: {
							frames: [
								{
									filename: 'undefined',
									absPath: '/assets/entry.client-AbCd1234.js',
								},
							],
						},
					},
				],
			},
		}),
	).toBe(false)
	expect(
		shouldDropSentryEvent(
			{
				exception: {
					values: [
						{
							type: 'RangeError',
							value: 'Maximum call stack size exceeded.',
							stacktrace: {
								frames: [
									{
										filename: 'undefined',
										absPath: '/assets/entry.client-AbCd1234.js',
									},
								],
							},
						},
					],
				},
				breadcrumbs: [
					{
						category: 'ui.click',
						message: 'font > font',
					},
				],
			},
			{ pageTranslated: true },
		),
	).toBe(false)
})

test('recognizes React Router CSRF abort messages (KCD-YN)', () => {
	expect(
		isReactRouterCsrfAbortError(
			new Error(
				'host header does not match `origin` header from a forwarded action request. Aborting the action.',
			),
		),
	).toBe(true)
	expect(
		isReactRouterCsrfAbortError(
			new Error(
				'x-forwarded-host header does not match `origin` header from a forwarded action request. Aborting the action.',
			),
		),
	).toBe(true)
	expect(
		isReactRouterCsrfAbortError(
			new Error('`origin` header is not a valid URL. Aborting the action.'),
		),
	).toBe(true)
	expect(
		isReactRouterCsrfAbortError(
			new Error(
				'`x-forwarded-host` or `host` headers are not provided. One of these is needed to compare the `origin` header from a forwarded action request. Aborting the action.',
			),
		),
	).toBe(true)
	expect(isReactRouterCsrfAbortError(new Error('Aborting the action.'))).toBe(
		false,
	)
	expect(isReactRouterCsrfAbortError('not an error')).toBe(false)
})

test('filters broken fetch monkey-patch crashing React Router (KCD-ZY / KCD-ZX)', () => {
	expect(
		hasInjectedFetchInterceptorBreadcrumbs({
			breadcrumbs: injectedFetchInterceptorBreadcrumbs,
		}),
	).toBe(true)

	expect(
		isBrokenClientFetchContractError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: "Cannot read properties of undefined (reading 'ok')",
						stacktrace: {
							frames: [
								{
									filename:
										'../../../../../node_modules/react-router/dist/development/chunk-LFPYN7LY.mjs',
									function: 'fetchAndApplyManifestPatches',
								},
							],
						},
					},
				],
			},
			breadcrumbs: injectedFetchInterceptorBreadcrumbs,
		}),
	).toBe(true)

	expect(
		isBrokenClientFetchContractError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: "Cannot read properties of undefined (reading 'status')",
						stacktrace: {
							frames: [
								{
									filename:
										'../../../../../node_modules/react-router/dist/development/chunk-LFPYN7LY.mjs',
									function: 'fetchAndDecodeViaTurboStream',
								},
							],
						},
					},
				],
			},
			breadcrumbs: injectedFetchInterceptorBreadcrumbs,
		}),
	).toBe(true)

	expect(
		isBrokenClientFetchContractError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: "Cannot read properties of undefined (reading 'ok')",
						stacktrace: {
							frames: [{ function: 'fetchAndApplyManifestPatches' }],
						},
					},
				],
			},
		}),
	).toBe(false)

	expect(
		isBrokenClientFetchContractError({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: "Cannot read properties of undefined (reading 'ok')",
						stacktrace: {
							frames: [{ function: 'fetchAndApplyManifestPatches' }],
						},
					},
				],
			},
			breadcrumbs: [
				...injectedFetchInterceptorBreadcrumbs,
				...Array.from({ length: 8 }, (_, index) => ({
					category: 'console',
					message: `unrelated console ${index}`,
				})),
			],
		}),
	).toBe(false)

	expect(
		shouldDropSentryEvent({
			exception: {
				values: [
					{
						type: 'TypeError',
						value: "Cannot read properties of undefined (reading 'ok')",
						stacktrace: {
							frames: [{ function: 'fetchAndApplyManifestPatches' }],
						},
					},
				],
			},
			breadcrumbs: injectedFetchInterceptorBreadcrumbs,
		}),
	).toBe(true)
})

function createEvalDaysRenderEvent(
	options: {
		value?: string
		functions?: Array<string>
		filename?: string | undefined
	} = {},
) {
	const value =
		options.value ?? "Cannot read properties of undefined (reading 'day')"
	const functions = options.functions ?? ['eval', '#render', '#days']
	const filename = 'filename' in options ? options.filename : '<anonymous>'
	return {
		exception: {
			values: [
				{
					type: 'TypeError',
					value,
					stacktrace: {
						frames: functions.map((fn) => ({
							filename,
							function: fn,
							lineno: 377,
							colno: 30,
							in_app: true,
						})),
					},
				},
			],
		},
	}
}

test.each(['<anonymous>', undefined])(
	'drops the evaluated #render / #days error with filename %s (KCD-112)',
	(filename) => {
		const event = createEvalDaysRenderEvent({ filename })
		expect(event.exception.values[0]?.stacktrace.frames[0]?.filename).toBe(
			filename,
		)
		expect(isInjectedEvalDaysRenderError(event)).toBe(true)
		expect(shouldDropSentryEvent(event)).toBe(true)
	},
)

test.each([
	[
		'a first-party bundle stack',
		{ filename: 'https://kentcdodds.com/assets/calendar-abc123.js' },
	],
	['different functions', { functions: ['eval', '#render', '#months'] }],
	[
		'an extra frame',
		{ functions: ['handleClick', 'eval', '#render', '#days'] },
	],
	['no frames', { functions: [] }],
	[
		'a different message',
		{ value: "Cannot read properties of undefined (reading 'month')" },
	],
])('keeps a similar day error with %s', (_, overrides) => {
	const event = createEvalDaysRenderEvent(overrides)
	expect(isInjectedEvalDaysRenderError(event)).toBe(false)
	expect(shouldDropSentryEvent(event)).toBe(false)
})
