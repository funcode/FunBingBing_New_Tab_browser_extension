/**
 * New tab wallpaper: a read-only consumer of the service worker's catalog and
 * Cache Storage. This page never fetches or caches wallpaper images. It is the
 * only writer of the display snapshot, which records the final image it last
 * applied. The rules live in src/page/wallpaper-controller.js; this script
 * binds them to the DOM.
 */

// The worker writes this cache and the catalog; the page only reads them.
const WALLPAPER_CACHE_NAME = 'funbingbing-wallpaper-cache-v2';
const CATALOG_KEY = 'bing_wallpaper_catalog_v2';
// The worker is also the only writer of the quote cache.
const QUOTE_STATE_KEY = 'cache_quote_state_v2';
// The worker owns the migration marker; the page only reads it.
const MIGRATION_STATE_KEY = 'wallpaper_migration_v2_state';
// DISPLAY_STATE_KEY is declared by early-preview.js in this global scope.

let currentWallpaperObjectUrl = null;
let currentImageDate = null;
let visibleWallpaperFinal = null;
const visibleWallpaperListeners = new Set();

function notifyVisibleWallpaper() {
	if (!visibleWallpaperListeners.size) return;
	setTimeout(() => {
		for (const listener of visibleWallpaperListeners) listener();
	}, 0);
}

function normalizeQuoteText(text) {
	if (typeof text !== 'string') return '';
	return text.trim().replace(/^[\"'“”‘’]+/, '').replace(/[\"'“”‘’]+$/, '').trim();
}

function revokeCurrentWallpaperObjectUrl() {
	if (currentWallpaperObjectUrl) {
		URL.revokeObjectURL(currentWallpaperObjectUrl);
		currentWallpaperObjectUrl = null;
	}
}

async function preloadWallpaperObjectUrl(objectUrl) {
	// Wait for the blob-backed image to decode so switching backgrounds does not flash.
	const img = new Image();
	img.src = objectUrl;
	if (typeof img.decode === 'function') {
		await img.decode();
		return;
	}
	await new Promise((resolve, reject) => {
		img.onload = () => resolve();
		img.onerror = () => reject(new Error('Wallpaper image failed to load'));
	});
}

async function blobToDataUrl(blob) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onloadend = () => resolve(reader.result);
		reader.onerror = () => reject(reader.error || new Error('Failed converting blob to data URL'));
		reader.readAsDataURL(blob);
	});
}

async function matchWallpaperBlob(url) {
	const cache = await caches.open(WALLPAPER_CACHE_NAME);
	const response = await cache.match(url);
	return response ? response.blob() : null;
}

function showWallpaperObjectUrl(objectUrl) {
	const body = document.getElementById('main-body');
	revokeCurrentWallpaperObjectUrl();
	currentWallpaperObjectUrl = objectUrl;
	body.style.backgroundImage = `url('${objectUrl}')`;
	body.removeAttribute('data-wallpaper-fallback');
	body.classList.remove('wallpaper-fallback-active');
	body.style.backgroundColor = '';
}

// Expose the gradient behind the body; no inline color is set (ADR-0006).
function activateFallbackPlaceholder() {
	const body = document.getElementById('main-body');
	revokeCurrentWallpaperObjectUrl();
	body.style.backgroundImage = '';
	body.style.backgroundColor = '';
	body.setAttribute('data-wallpaper-fallback', 'visible');
	body.classList.add('wallpaper-fallback-active');
	visibleWallpaperFinal = null;
	notifyVisibleWallpaper();
}

function setFooterText(text) {
	var headline_text = document.getElementById('headline');
	headline_text.textContent = text ?? '';
}

// pre-load image from url
// then change background image and footer text after loading is finished

const wallpaperView = {
	async applyFinal({ view, entry, blob, isCurrent }) {
		const objectUrl = URL.createObjectURL(blob);
		// An image that fails to decode is not applied: the current background,
		// contents and display snapshot stay.
		const decoded = await preloadWallpaperObjectUrl(objectUrl).then(() => true, (decodeError) => {
			console.warn('Wallpaper image failed to decode:', decodeError);
			return false;
		});
		if (!decoded || !isCurrent()) {
			URL.revokeObjectURL(objectUrl);
			return false;
		}
		currentImageDate = view.date;
		setContents(entry);
		showWallpaperObjectUrl(objectUrl);
		visibleWallpaperFinal = Object.freeze({ date: view.date, imageId: view.imageId, url: view.url, blob });
		notifyVisibleWallpaper();
		return true;
	},
	applyPreview({ view, entry, blob }) {
		currentImageDate = view.date;
		setContents(entry);
		showWallpaperObjectUrl(URL.createObjectURL(blob));
		visibleWallpaperFinal = null;
		notifyVisibleWallpaper();
	},
	refreshContents({ entry }) {
		setContents(entry);
	},
	showUpdating() {
		setFooterText(i18n('updating_wallpaper'));
	},
	showFallback: activateFallbackPlaceholder
};

// Upgrade: until migration is complete, the page asks the worker which phase
// its start-up run reached. Once the migrated catalog is verified, the page
// turns the retained legacy display inputs into the v2 display state, unless a valid
// one already exists, and acknowledges it. The legacy inputs are read only then.
async function handOffMigratedDisplayState() {
	if (readConf(MIGRATION_STATE_KEY)?.phase === 'complete') return;
	const status = await chrome.runtime.sendMessage({ type: 'migrationStatus' });
	if (status?.phase !== 'verified') return;
	const [{ isEmptyDisplayState, isUhdEnabled, isValidDisplaySnapshot }, { buildMigratedDisplayState }] = await Promise.all([
		import(chrome.runtime.getURL('src/helpers/display-state.js')),
		import(chrome.runtime.getURL('src/helpers/migration.js'))
	]);
	const current = await readStorageKey(DISPLAY_STATE_KEY);
	if (!isValidDisplaySnapshot(current) && !isEmptyDisplayState(current)) {
		const [catalog, wallpaperUrl, wallpaperDate, sync] = await Promise.all([
			readStorageKey(CATALOG_KEY),
			readStorageKey('wallpaper_url'),
			readStorageKey('wallpaper_date'),
			chrome.storage.sync.get('enable_uhd_wallpaper')
		]);
		const enableUhd = isUhdEnabled(sync.enable_uhd_wallpaper);
		const migrated = buildMigratedDisplayState(catalog, { wallpaperUrl, wallpaperDate }, enableUhd);
		// Another tab may have handed off, or completed migration, meanwhile:
		// its v2 state takes priority over this tab's legacy inputs.
		const [latest, marker] = await Promise.all([readStorageKey(DISPLAY_STATE_KEY), readStorageKey(MIGRATION_STATE_KEY)]);
		if (marker?.phase === 'complete') return;
		if (!isValidDisplaySnapshot(latest) && !isEmptyDisplayState(latest)) {
			await writeConf(DISPLAY_STATE_KEY, migrated);
		}
	}
	chrome.runtime.sendMessage({ type: 'migrationDisplayStateReady' }).catch((err) => {
		console.warn('Migration acknowledgement failed:', err);
	});
}

// Once per page.
const migrationHandOff = handOffMigratedDisplayState().catch((err) => {
	console.warn('Migration display state handoff failed:', err);
});

// Every controller action, including startup, clicks and catalog
// notifications, follows the handoff, so it never overwrites a newer
// selection. A valid v2 snapshot lets the page start at once: the handoff then
// only acknowledges.
const wallpaperControllerReady = Promise.all([
	import(chrome.runtime.getURL('src/page/wallpaper-controller.js')),
	import(chrome.runtime.getURL('src/helpers/display-state.js'))
]).then(async ([{ createWallpaperController }, { isValidDisplaySnapshot }]) => {
	if (!isValidDisplaySnapshot(readConf(DISPLAY_STATE_KEY))) {
		await migrationHandOff;
	}
	return createWallpaperController({
		readCatalog: () => readStorageKey(CATALOG_KEY),
		readDisplayState: () => readStorageKey(DISPLAY_STATE_KEY),
		writeDisplayState: (snapshot) => writeConf(DISPLAY_STATE_KEY, snapshot),
		matchImage: matchWallpaperBlob,
		toDataUrl: blobToDataUrl,
		requestImage: ({ date, resolution }) => chrome.runtime.sendMessage({ type: 'ensureWallpaperCached', date, resolution }),
		readUhdSetting: async () => (await chrome.storage.sync.get('enable_uhd_wallpaper')).enable_uhd_wallpaper,
		view: wallpaperView
	});
});

// --- Main entry point ---
async function initWallpaper({ reconnect = false } = {}) {
	// The page starts from committed state while the worker refreshes.
	const refreshed = chrome.runtime.sendMessage({ type: 'refreshWallpaperCatalog' }).catch((err) => {
		console.debug('Wallpaper catalog refresh unavailable:', err);
	});
	const quoteSync = syncQuotes({ reconnect }).catch((err) => console.error('Quote sync failed:', err));
	const controller = await wallpaperControllerReady;
	await controller.initialize();
	await refreshed;
	// A lease denied against the catalog at start is requested again once the
	// refresh has committed, e.g. the first catalog after installation.
	quoteSync.then((granted) => granted || syncQuotes()).catch((err) => console.error('Quote sync failed:', err));
	await controller.catalogRefreshed();
}

async function switchWallpaper(offset) {
	const controller = await wallpaperControllerReady;
	await controller.navigate(offset);
}

async function switchPrevWallpaper() {
	await switchWallpaper(1);
}

async function switchNextWallpaper() {
	await switchWallpaper(-1);
}

// set wallpaper download link

function handleQuoteLinkClick() {
	// A missing quote only retries the quote sync; no wallpaper state changes.
	syncQuotes().catch((err) => console.error('Quote sync failed:', err));
}

function getDefaultQuotePlaceholderData() {
	return {
		text: '',
		source: i18n('quote_of_the_day_search'),
		link: 'https://www.bing.com/search?q=quote%20of%20the%20day&mkt=zh-CN&form=QBRE',
		caption: ''
	};
}

function renderQuoteSection(quoteData) {
	const qt = document.getElementById('quote-text');
	const qf = document.getElementById('quote-full-text');
	const qsLinkElem = document.getElementById('quote-source-link');
	const qc = document.getElementById('quote-caption');
	if (!quoteData) {
		const hasExistingQuoteUiContent = Boolean(
			qt?.textContent?.trim() ||
			qf?.textContent?.trim() ||
			qsLinkElem?.textContent?.trim() ||
			qc?.textContent?.trim()
		);
		if (hasExistingQuoteUiContent) return;
		quoteData = getDefaultQuotePlaceholderData();
	}
	const hasQuoteText = typeof quoteData?.text === 'string' && quoteData.text.trim().length > 0;

	if (hasQuoteText) {
		let raw = normalizeQuoteText(quoteData.text);
		const wrapped = `“${raw}”`;
		if (qt) qt.textContent = wrapped;
		if (qf) qf.textContent = wrapped;
	} else {
		if (qt) qt.textContent = '';
		if (qf) qf.textContent = '';
	}

	if (qsLinkElem) {
		qsLinkElem.removeEventListener('click', handleQuoteLinkClick);
		if (!hasQuoteText) {
			qsLinkElem.addEventListener('click', handleQuoteLinkClick);
		}
		if (quoteData && quoteData.source) {
			qsLinkElem.textContent = quoteData.source;
			qsLinkElem.style.display = 'inline';
		} else {
			qsLinkElem.textContent = '';
			qsLinkElem.style.display = 'none';
		}
		let href = quoteData?.link;
		if (!href && quoteData?.source) {
			const encodedSource = encodeURIComponent(quoteData.source);
			href = `https://cn.bing.com/search?q=${encodedSource}&form=BTQUOT`;
		}
		if (href) {
			qsLinkElem.setAttribute('href', href);
			qsLinkElem.setAttribute('rel', 'noopener noreferrer');
			qsLinkElem.setAttribute('target', '_blank');
		} else {
			qsLinkElem.removeAttribute('href');
			qsLinkElem.removeAttribute('rel');
			qsLinkElem.removeAttribute('target');
		}
	}

	if (qc) {
		qc.textContent = quoteData?.caption || '';
	}
}

function normalizeQuoteForRender(rawQuote) {
	if (!rawQuote || typeof rawQuote !== 'object') return null;
	const text = normalizeQuoteText(rawQuote.text);
	if (!text) return null;
	return {
		text,
		source: typeof rawQuote.source === 'string' ? rawQuote.source : '',
		caption: typeof rawQuote.caption === 'string' ? rawQuote.caption : '',
		link: typeof rawQuote.link === 'string' && rawQuote.link.trim()
			? rawQuote.link
			: rawQuote.source
				? `https://cn.bing.com/search?q=${encodeURIComponent(rawQuote.source)}&form=BTQUOT`
				: ''
	};
}

function getCachedQuotesFromState(state = readConf(QUOTE_STATE_KEY)) {
	return state && typeof state === 'object' && state.quotes && typeof state.quotes === 'object'
		? state.quotes
		: {};
}

function getQuoteForImage(image, quoteCache = getCachedQuotesFromState()) {
	if (!image || typeof image !== 'object') return null;
	return normalizeQuoteForRender(quoteCache?.[image.date]);
}

// --- The 2 functions below are adapted from FunBingBing repo ---
	const selectFirst = (doc, selectors) => {
		for (const selector of selectors) {
			const element = doc.querySelector(selector);
			if (element) return element;
		}
		return null;
	};
	function extractQuote(doc) {
		const textElement = selectFirst(doc, [
			'#bt_qotdText .bt_quoteText',
			'.bt_quoteText',
			'.quoteText',
			'.qotd_quote[data-quote-text]',
			'.qotd_quote_clickable .qotd_quote',
			'.qotd_quote_clickable',
			'.qotd_quote'
		]);
		const text = textElement
			? normalizeQuoteText(textElement.getAttribute('data-quote-text') || textElement.textContent)
			: null;

		const authorElement = selectFirst(doc, [
			'#bt_qotdText .bt_author .b_mText a',
			'.qotd_author a',
			'.qotd_author',
			'.qotd_footer a'
		]);
		const author = authorElement ? authorElement.textContent.trim() : null;
		const authorLink = authorElement
			? (authorElement.closest('a') || authorElement.querySelector('a'))
			: null;
		const authorHref = authorLink ? authorLink.getAttribute('href') || '' : '';

		const description = selectFirst(doc, ['.qotd_footer .qotd_desc', '.qotd_desc']);
		const caption = description?.textContent.trim()
			|| description?.getAttribute('aria-label')?.trim()
			|| doc.querySelector('.qotdAuthorCardDescription')?.textContent.trim()
			|| doc.querySelector('#bt_qotdText .bt_authorCaption')?.textContent.trim()
			|| null;

		return { text, author, authorHref, caption };
	}

async function scrapeQuoteOfTheDay() {
	try {
		const response = await fetch("https://cn.bing.com/search?q=quote%20of%20the%20day&mkt=zh-CN&form=QBRE", {
			body: null,
			method: "GET",
			mode: "cors",
			cache: "no-store",
			credentials: "include"
		});
		if (!response.ok) return null;
		const doc = new DOMParser().parseFromString(await response.text(), "text/html");
		const { text, author, authorHref, caption } = extractQuote(doc);
		// A missing caption element is an empty caption, which the worker keeps
		// as a best-effort quote and still tries to recover.
		return text && author ? { text, source: author, link: authorHref, caption: caption || '' } : null;
	} catch (e) {
		console.error("Failed to scrape quote of the day:", e);
		return null;
	}
}

// Only the page holding the worker's quote lease scrapes Bing's quote. The
// worker stores it, falls back to qotd_url for dates still missing, and
// broadcasts quotesUpdated. Quote work never delays the wallpaper. After a
// reconnect the worker may bypass one active backoff window. Resolves to
// whether a lease was granted.
async function syncQuotes({ reconnect = false } = {}) {
	const lease = await chrome.runtime.sendMessage({ type: 'requestQuoteLease', reconnect });
	if (!lease?.granted) return false;
	const quote = lease.scrape ? await scrapeQuoteOfTheDay() : null;
	// The quote renders only once the worker accepts and stores it.
	// An empty result still lets the worker try the qotd_url fallback.
	await chrome.runtime.sendMessage({ type: 'syncQuotesForImages', date: lease.date, token: lease.token, quote });
	return true;
}

function setContents(image) {
	if (!image) return;
	const quoteData = getQuoteForImage(image);

	// --- Format date helper ---
	const formatDate = (isoDate) => {
		if (!isoDate) return '';
		if (/^\d{8}$/.test(isoDate)) return `${isoDate.slice(0, 4)}/${isoDate.slice(4, 6)}/${isoDate.slice(6, 8)}`;
		if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate.replace(/-/g, '/');
		return isoDate;
	};

	// --- Set footer and headline link ---
	setFooterText(image.headline);
	const headlineLink = document.getElementById('headline-link');
	if (headlineLink && image.clickUrl) headlineLink.href = `https://cn.bing.com${image.clickUrl}`;

	// --- Prepare content ---
	const contents = {
		text: image.headline || '',
		title: image.title || '',
		copyright: image.copyright || '',
		isoDate: image.date || '',
		description: image.description || '',
		descriptionPara2: image.descriptionPara2 || '',
		descriptionPara3: image.descriptionPara3 || ''
	};

	// --- Update description block ---
	const descDiv = document.getElementById('description');
	if (descDiv) {
		// Title
		const titleP = descDiv.querySelector('p.title');
		if (titleP) {
			titleP.innerHTML = `${contents.text}&nbsp;|&nbsp;${contents.title} (${contents.copyright})&nbsp;-&nbsp;${formatDate(contents.isoDate)}`;
		}

		// Descriptions + QuickFact
		const subSpan = descDiv.querySelector('span.sub');
		if (subSpan) {
			let html = [contents.description, contents.descriptionPara2, contents.descriptionPara3]
				.filter(Boolean)
				.map(text => `<p>${text}</p>`)
				.join('');

			// QuickFact
			if (image.quickFact) {
/* 				const isWindows = navigator.userAgentData
					? navigator.userAgentData.platform.toLowerCase().startsWith('win')
					: navigator.userAgent.toLowerCase().includes('windows');
				const size = isWindows ? { w: 16, h: 16 } : { w: 24, h: 24 }; */
				html += `<p style="font-style: italic;">
						<!-- License: CC Attribution. Made by Mobirise: https://mobiriseicons.com/ -->
						<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class="icon-quick-fact" preserveAspectRatio="xMidYMid meet">
  							<path vector-effect="non-scaling-stroke" d="M17.2 16c-.3 0-.49.31-.35.57l.79 1.59c.22.5.97.13.71-.35l-.79-1.59c-.06-.13-.2-.22-.35-.22zM5.19 5.6c-.38 0-.56.58-.18.76l1.59.79c.48.26.86-.48.35-.7l-1.59-.79zM24 8.4c0 .22-.18.4-.4.4h-1.6c-.22 0-.4-.18-.4-.4s.18-.4.4-.4h1.6c.22 0 .4.18.4.4zM14 0c.22 0 .4.18.4.4v1.6c0 .22-.18.4-.4.4s-.4-.18-.4-.4V.4c0-.22.18-.4.4-.4zm-4.07 3.22c-.2-.04-.43-.04-.64.08-.21.12-.32.33-.38.52-.06.2-.08.4-.08.62-.01.44.06.95.13 1.47s.16 1.03.2 1.46c.08.76-.15.97-.6 1.36-.33.28-.79.57-1.22.92-.43.31-.86.62-1.18.93-.13.12-.25.24-.4.48-.1.18-.18.4-.13.64s.23.4.4.52c.17.11.37.19.58.26.43.14.95.24 1.48.33.53.09 1.07.17 1.5.27.76.16.93.41 1.17.97.17.39.31.9.48 1.37s.34.98.55 1.37c.1.2.21.37.35.52.14.15.33.28.57.3.24.02.45-.08.61-.2.16-.12.3-.28.44-.45.27-.35.53-.8.79-1.26s.5-.92.73-1.29c.33-.66.73-.72 1.33-.77.44-.02.98-.01 1.52-.01.67 0 1.07-.02 1.52-.08.22-.03.43-.08.62-.16.19-.08.38-.21.48-.44s.06-.46-.01-.65c-.07-.19-.18-.37-.31-.55-.26-.36-.62-.74-.99-1.11-.37-.37-.76-.75-1.05-1.06-.54-.56-.5-.71-.3-1.3.14-.41.36-.9.56-1.4.2-.49.39-.99.5-1.42.05-.22.09-.42.07-.63s-.08-.44-.27-.61c-.19-.16-.42-.19-.63-.18-.21 0-.42.05-.66.11-.46.13-.98.34-1.5.57-.52.22-1.05.5-1.48.67-.69.29-1.05.2-1.61-.13-.37-.23-.8-.64-1.24-.94-.44-.3-.87-.64-1.28-.84a2.4 2.4 0 0 0-.6-.22zm.24.94c.33.16.75.49 1.18.78.43.3.87.7 1.26.96.4.25.72.47 1.11.5.4.03.76-.12 1.22-.3.46-.18.99-.46 1.5-.68.51-.22 1.02-.42 1.4-.53.5-.16.55.05.49.35-.08.35-.26.82-.46 1.31-.2.48-.41.98-.57 1.43-.16.45-.3.7-.2 1.11.09.39.36.66.68 1.0.32.34.7.72 1.07 1.09.37.36.71.73.92 1.02.33.42-.08.5-.25.53-.37.06-.88.07-1.4.07-.53 0-1.07 0-1.55.01-.48.02-.86.02-1.2.22s-.54.53-.77.93c-.24.4-.49.87-.74 1.32-.25.45-.5.87-.72 1.16-.33.35-.45.28-.64-.05-.17-.32-.34-.78-.5-1.26-.17-.48-.33-.99-.49-1.42-.17-.43-.3-.78-.6-1.04-.31-.26-.68-.33-1.15-.42-.46-.1-1.01-.18-1.53-.27-.52-.09-1.02-.2-1.37-.31-.53-.16-.3-.42-.14-.56.26-.25.66-.55 1.09-.85.42-.3.87-.6 1.25-.89.37-.28.68-.5.84-.87.16-.37.11-.74.07-1.2-.05-.46-.13-.98-.2-1.48-.07-.5-.13-.99-.12-1.35-.02-.36.18-.46.55-.3zM8.4 13.6c-.1 0-.2.05-.27.12L.51 21.32c-.72.71-.62 1.71-.08 2.25.54.54 1.53.63 2.25-.08l7.59-7.59c.39-.38-.2-.95-.56-.57l-7.59 7.59c-.46.46-.86.34-1.12.08-.26-.26-.38-.66.08-1.12l7.61-7.6c.26-.25.07-.69-.29-.69z"/>
						</svg>${image.quickFact}</p>`;
			}
			subSpan.innerHTML = html;
		}
	}

	// The quiz is cleared on every render and rebuilt only from a complete payload.
	const trivia = image.triviaState === 'complete' ? image.triviaData : null;

	// --- Set daily quiz question ---
	const quizDiv = document.getElementById('daily-quiz-title');
	if (quizDiv) {
		quizDiv.textContent = trivia?.question || '';
	}

	// --- Render daily quiz options ---
	const optionsUl = document.getElementById('daily-quiz-options');
	if (optionsUl) {
		optionsUl.innerHTML = ''; // clear previous
		(Array.isArray(trivia?.options) ? trivia.options : []).forEach(option => {
			const li = document.createElement('li');
			li.className = 'option';

			const a = document.createElement('a');
			a.href = `https://cn.bing.com${option.url}`;
			a.target = '_blank';
			//a.setAttribute('data-h', 'ID=HpApp,28281.1');
			a.setAttribute('aria-label', `Answer: ${option.bullet}`);

			const bullet = document.createElement('span');
			bullet.className = 'bullet';
			bullet.textContent = option.bullet;

			const answer = document.createElement('span');
			answer.className = 'answer';
			answer.textContent = option.text;

			a.append(bullet, answer);
			li.appendChild(a);
			optionsUl.appendChild(li);
		});
	}
	// --- Populate quote of the day blocks ---
	renderQuoteSection(quoteData || null);
}

function updateQuoteOnly(image, quoteCache) {
	if (!image) return;
	renderQuoteSection(getQuoteForImage(image, quoteCache));
}

function wallpaperInitializationIsDeferred() {
	return document.documentElement.dataset.networkStatus === 'offline';
}

async function refreshCurrentQuoteFromStorage() {
	// quotesUpdated can arrive before this page's confCache sees storage.onChanged.
	// Fresh-read the quote state written by background before repainting.
	const quoteCache = getCachedQuotesFromState(await readStorageKey(QUOTE_STATE_KEY));
	updateQuoteOnly({ date: currentImageDate }, quoteCache);
}

chrome.runtime.onMessage.addListener((message) => {
	if (message && message.type === 'wallpaperCatalogUpdated') {
		if (wallpaperInitializationIsDeferred()) return;
		wallpaperControllerReady
			.then((controller) => controller.catalogUpdated(message.dates))
			.catch((err) => console.error('Failed to apply catalog update:', err));
	}
	if (message && message.type === 'quotesUpdated') {
		if (!Array.isArray(message.updatedDates) || message.updatedDates.length === 0) return;
		const activeDate = currentImageDate;
		if (activeDate && message.updatedDates.includes(activeDate)) {
			refreshCurrentQuoteFromStorage().catch((err) => {
				console.error('Failed to refresh quote from storage:', err);
			});
		}
	}
});

// --------------------------------------------------

// init wallpaper
// Offline startup defers all cached-image work until the reconnect event.
if (!wallpaperInitializationIsDeferred()) {
	initWallpaper().catch((err) => console.error('initWallpaper() failed:', err));
}

window.addEventListener('funbingbing:networkstatuschange', (event) => {
	if (event.detail?.status === 'online' && event.detail?.previousStatus === 'offline') {
		initWallpaper({ reconnect: true }).catch((err) => console.error('Wallpaper refresh after reconnect failed:', err));
	}
});

var left_nav_btn = document.getElementById('leftNav');
left_nav_btn.onclick = switchPrevWallpaper;
var right_nav_btn = document.getElementById('rightNav');
right_nav_btn.onclick = switchNextWallpaper;

// The controls are disabled while the catalog has no current or historical
// entry to navigate; their clicks then change nothing.
const navigableDatesReady = import(chrome.runtime.getURL('src/helpers/retention.js'))
	.then(({ getNavigableDates }) => getNavigableDates);

function updateNavControls(catalog) {
	navigableDatesReady.then((getNavigableDates) => {
		const disabled = String(getNavigableDates(catalog, catalog?.refreshState?.date).length === 0);
		left_nav_btn.setAttribute('aria-disabled', disabled);
		right_nav_btn.setAttribute('aria-disabled', disabled);
	}).catch((err) => console.error('Failed to update navigation controls:', err));
}

updateNavControls(readConf(CATALOG_KEY));
chrome.storage.onChanged.addListener((changes, area) => {
	if (area === 'local' && CATALOG_KEY in changes) {
		updateNavControls(changes[CATALOG_KEY].newValue);
	}
	// The open page follows the shared UHD setting to the displayed image's
	// configured resolution.
	if (area === 'sync' && 'enable_uhd_wallpaper' in changes) {
		if (wallpaperInitializationIsDeferred()) return;
		wallpaperControllerReady
			.then((controller) => controller.resolutionChanged())
			.catch((err) => console.error('Failed to apply the resolution change:', err));
	}
});
