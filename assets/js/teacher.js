/**
 * TBT Fill — teacher page.
 *
 * Two independent parts, each starting only if its markup is on the page:
 *   - the library: search and class filter, copy link, QR code, delete
 *     with an in-page confirmation
 *   - the builder: phrase rows, the paste box, the live tile preview,
 *     reordering, save / publish / share
 *
 * The tile preview comes from the server (TBTF_Phrase::tokenize via the
 * /manage/tiles route): this file never splits a phrase itself, so what the
 * teacher sees is exactly what students get.
 *
 * Vanilla JS, no dependencies beyond the self-hosted QR library.
 */
( function () {
	'use strict';

	var cfg = window.tbtfTeacher || {};
	var t = cfg.i18n || {};

	/* ------------------------------------------------------------------ *
	 * Helpers
	 * ------------------------------------------------------------------ */

	/** sprintf-lite: %d / %s in order, or %1$d / %2$s by position. */
	function fmt( str ) {
		var args = Array.prototype.slice.call( arguments, 1 );
		var i = 0;
		return String( str || '' ).replace( /%(?:(\d+)\$)?[ds]/g, function ( _, pos ) {
			var v = pos ? args[ parseInt( pos, 10 ) - 1 ] : args[ i++ ];
			return v === undefined ? '' : String( v );
		} );
	}

	function el( tag, attrs, children ) {
		var node = document.createElement( tag );
		Object.keys( attrs || {} ).forEach( function ( key ) {
			var val = attrs[ key ];
			if ( val === null || val === undefined || val === false ) {
				return;
			}
			if ( key === 'text' ) {
				node.textContent = val;
			} else if ( key === 'className' ) {
				node.className = val;
			} else if ( key.indexOf( 'on' ) === 0 && typeof val === 'function' ) {
				node.addEventListener( key.slice( 2 ), val );
			} else {
				node.setAttribute( key, val === true ? '' : val );
			}
		} );
		( children || [] ).forEach( function ( child ) {
			if ( child === null || child === undefined ) {
				return;
			}
			node.appendChild( typeof child === 'string' ? document.createTextNode( child ) : child );
		} );
		return node;
	}

	function api( method, path, body ) {
		return fetch( cfg.restBase + path, {
			method: method,
			credentials: 'same-origin',
			headers: {
				'X-WP-Nonce': cfg.nonce,
				'Content-Type': 'application/json'
			},
			body: body ? JSON.stringify( body ) : undefined
		} ).then( function ( res ) {
			return res.json().catch( function () { return {}; } ).then( function ( data ) {
				if ( res.ok ) {
					return data;
				}
				var msg = ( data && data.message ) || t.networkError;
				if ( data && data.code === 'rest_cookie_invalid_nonce' ) {
					msg = t.staleNonce;
				}
				var err = new Error( msg );
				err.code = data && data.code;
				throw err;
			} );
		}, function () {
			throw new Error( t.networkError );
		} );
	}

	function copyText( text, button ) {
		var label = button.textContent;
		function done() {
			button.textContent = t.copied;
			setTimeout( function () { button.textContent = label; }, 1600 );
		}
		function fallback() {
			var area = el( 'textarea', { readonly: true, style: 'position:fixed;opacity:0' } );
			area.value = text;
			document.body.appendChild( area );
			area.select();
			try {
				document.execCommand( 'copy' );
				done();
			} catch ( e ) {}
			document.body.removeChild( area );
		}
		if ( navigator.clipboard && navigator.clipboard.writeText ) {
			navigator.clipboard.writeText( text ).then( done, fallback );
		} else {
			fallback();
		}
	}

	function drawQr( target, url ) {
		target.innerHTML = '';
		if ( ! url || typeof window.QRCode === 'undefined' ) {
			return;
		}
		/* eslint-disable no-new */
		new window.QRCode( target, {
			text: url,
			width: 176,
			height: 176,
			colorDark: '#0E2A4F',
			colorLight: '#FFFFFF',
			correctLevel: window.QRCode.CorrectLevel.M
		} );
	}

	function showError( box, message ) {
		if ( ! box ) {
			return;
		}
		box.textContent = message || '';
		box.hidden = ! message;
		if ( message ) {
			box.scrollIntoView( { behavior: 'smooth', block: 'center' } );
		}
	}

	/* ------------------------------------------------------------------ *
	 * Library
	 * ------------------------------------------------------------------ */

	function initLibrary( root ) {
		var errorBox = root.querySelector( '[data-role="error"]' );
		var modal = document.querySelector( '[data-role="qr-modal"]' );
		var filter = initFilter( root, modal );

		/* Rows and groups are found by their behavioural attributes, never by
		   the class names the design owns. */
		root.addEventListener( 'click', function ( e ) {
			var btn = e.target.closest( 'button[data-role]' );
			if ( ! btn ) {
				return;
			}
			var role = btn.getAttribute( 'data-role' );
			var row = btn.closest( '[data-id]' );
			var confirmBox = row && row.querySelector( '[data-role="confirm"]' );
			var actions = row && row.querySelector( '[data-role="actions"]' );

			if ( role === 'copy' ) {
				copyText( btn.getAttribute( 'data-url' ), btn );
			} else if ( role === 'qr' && modal ) {
				modal.querySelector( '[data-role="qr-title"]' ).textContent = btn.getAttribute( 'data-title' );
				drawQr( modal.querySelector( '[data-role="qr-target"]' ), btn.getAttribute( 'data-url' ) );
				modal.hidden = false;
				modal.querySelector( '[data-role="qr-close"]' ).focus();
			} else if ( role === 'filter-clear' && filter ) {
				filter.clearSearch();
			} else if ( role === 'filter-reset' && filter ) {
				filter.reset();
			} else if ( role === 'delete' && confirmBox ) {
				actions.hidden = true;
				confirmBox.hidden = false;
				confirmBox.querySelector( '[data-role="confirm-no"]' ).focus();
			} else if ( role === 'confirm-no' && confirmBox ) {
				confirmBox.hidden = true;
				actions.hidden = false;
			} else if ( role === 'confirm-yes' && row ) {
				btn.disabled = true;
				api( 'DELETE', 'sets/' + row.getAttribute( 'data-id' ) ).then( function () {
					var group = row.closest( '[data-role="group"]' );
					row.remove();
					if ( group && ! group.querySelector( '[data-id]' ) ) {
						group.remove();
					}
					// Counts, the summary and the class dropdown are all
					// counting rows that no longer exist.
					if ( filter ) {
						filter.refresh();
					}
				} ).catch( function ( err ) {
					btn.disabled = false;
					showError( errorBox, err.message );
				} );
			}
		} );

		if ( modal ) {
			var close = function () { modal.hidden = true; };
			modal.addEventListener( 'click', function ( e ) {
				if ( e.target === modal || e.target.closest( '[data-role="qr-close"]' ) ) {
					close();
				}
			} );
			document.addEventListener( 'keydown', function ( e ) {
				if ( e.key === 'Escape' && ! modal.hidden ) {
					close();
				}
			} );
		}
	}

	/* ------------------------------------------------------------------ *
	 * Library filter — ported from TBT Swipe's Admin Bar, plus a search
	 * through the phrases themselves.
	 * ------------------------------------------------------------------ */

	var FILTER_Q_PARAM = 'tbtf_q';
	var FILTER_CLASS_PARAM = 'tbtf_class';
	var HIT_MAX = 90;

	/**
	 * Case- and diacritic-insensitive: "malas" finds "Małas", "sroda" finds
	 * "Środa". ł does not decompose under NFD, so it is mapped by hand.
	 */
	function fold( value ) {
		return String( value || '' ).replace( /[łŁ]/g, 'l' ).normalize( 'NFD' ).replace( /[̀-ͯ]/g, '' ).toLowerCase();
	}

	function roleIn( scope, name ) {
		return scope.querySelector( '[data-role="' + name + '"]' );
	}

	function plural( n ) {
		return 1 === n ? t.itemOne : t.itemMany;
	}

	/**
	 * Show the match inside a piece of text, and nothing else. Built out of
	 * nodes, never innerHTML: the text is something the teacher typed.
	 *
	 * @param {Element} node Element to rewrite.
	 * @param {string}  text Source text from a data attribute — the element's
	 *                       own text may already hold a mark.
	 * @param {string}  q    Folded query, or '' to strip the marks.
	 */
	function highlight( node, text, q ) {
		if ( ! node ) {
			return;
		}
		var folded = fold( text );
		var at = q ? folded.indexOf( q ) : -1;

		/* fold() keeps length for the Polish letters. If some other character
		   changed it the indices no longer line up, so skip the mark rather
		   than highlight the wrong letters. */
		if ( -1 === at || folded.length !== text.length ) {
			if ( node.firstElementChild || node.textContent !== text ) {
				node.textContent = text;
			}
			return;
		}

		node.textContent = '';
		node.appendChild( document.createTextNode( text.slice( 0, at ) ) );
		node.appendChild( el( 'mark', { className: 'tbtf-hit', text: text.slice( at, at + q.length ) } ) );
		node.appendChild( document.createTextNode( text.slice( at + q.length ) ) );
	}

	/**
	 * The line under a row that matched only through its phrases: the first
	 * matching phrase in quotes, trimmed around the match, "+N more".
	 *
	 * @param {Element}       line The row's [data-role=item-hit].
	 * @param {Object}        data Cached row data.
	 * @param {number[]|null} hits Indexes of matching phrases, or null to clear.
	 * @param {string}        q    Folded query.
	 */
	function fillHitLine( line, data, hits, q ) {
		if ( ! line ) {
			return;
		}
		if ( ! hits || ! hits.length ) {
			if ( ! line.hidden || line.firstChild ) {
				line.textContent = '';
				line.hidden = true;
			}
			return;
		}

		var i = hits[ 0 ];
		var side = -1 !== data.folded[ i ][ 0 ].indexOf( q ) ? 0 : 1;
		var text = data.pairs[ i ][ side ];
		var folded = data.folded[ i ][ side ];
		var at = folded.indexOf( q );
		var aligned = folded.length === text.length;
		var start = 0;
		var end = text.length;

		if ( text.length > HIT_MAX ) {
			// Centre the match in the window, then pull the window back
			// inside the phrase.
			start = Math.max( 0, at - Math.floor( Math.max( 0, HIT_MAX - q.length ) / 2 ) );
			end = Math.min( text.length, start + HIT_MAX );
			start = Math.max( 0, Math.min( start, end - HIT_MAX ) );
			end = Math.min( text.length, Math.max( end, at + q.length ) );
		}

		var lead = start > 0 ? '…' : '';
		var tail = end < text.length ? '…' : '';
		var quote = String( t.hitQuote || '“%1$s”' ).split( '%1$s' );

		line.textContent = '';
		if ( aligned ) {
			line.appendChild( document.createTextNode( quote[ 0 ] + lead + text.slice( start, at ).replace( /^\s+/, lead ? '' : '$&' ) ) );
			line.appendChild( el( 'mark', { className: 'tbtf-hit', text: text.slice( at, at + q.length ) } ) );
			line.appendChild( document.createTextNode( text.slice( at + q.length, end ).replace( /\s+$/, tail ? '' : '$&' ) + tail + ( quote[ 1 ] || '' ) ) );
		} else {
			line.appendChild( document.createTextNode( quote[ 0 ] + lead + text.slice( start, end ).trim() + tail + ( quote[ 1 ] || '' ) ) );
		}
		if ( hits.length > 1 ) {
			line.appendChild( el( 'span', { className: 'tbtf-hit-more', text: fmt( t.hitMore, hits.length - 1 ) } ) );
		}
		line.hidden = false;
	}

	/**
	 * @return {Object|null} { refresh, clearSearch, reset }, or null when the
	 *                       library has no filter (no sets on load).
	 */
	function initFilter( root, modal ) {
		var input = roleIn( root, 'filter-q' );
		if ( ! input ) {
			return null;
		}
		var head = roleIn( root, 'library-head' );
		var bar = roleIn( root, 'filter' );
		var endLine = roleIn( root, 'filter-end' );
		var classSelect = roleIn( root, 'filter-class' );
		var clearBtn = roleIn( root, 'filter-clear' );
		var summary = roleIn( root, 'filter-summary' );
		var summaryText = roleIn( root, 'filter-summary-text' );
		var filterEmpty = roleIn( root, 'filter-empty' );
		var libraryEmpty = roleIn( root, 'library-empty' );
		var cache = new WeakMap();
		var typing = null;

		/* Parsed and folded once per row, never per keystroke. A deleted row
		   takes its entry with it. */
		function rowData( row ) {
			var data = cache.get( row );
			if ( data ) {
				return data;
			}
			var pairs = [];
			try {
				pairs = JSON.parse( row.getAttribute( 'data-search-items' ) || '[]' );
			} catch ( e ) {}
			if ( ! Array.isArray( pairs ) ) {
				pairs = [];
			}
			pairs = pairs.map( function ( p ) {
				return [ String( ( p && p[ 0 ] ) || '' ), String( ( p && p[ 1 ] ) || '' ) ];
			} );
			data = {
				title: row.getAttribute( 'data-search-title' ) || '',
				label: row.getAttribute( 'data-search-label' ) || '',
				chip: row.getAttribute( 'data-search-chip' ) || '',
				pairs: pairs,
				folded: pairs.map( function ( p ) { return [ fold( p[ 0 ] ), fold( p[ 1 ] ) ]; } )
			};
			data.foldedName = fold( data.title ) + '\n' + fold( data.label ) + '\n' + fold( data.chip );
			cache.set( row, data );
			return data;
		}

		function applyFilter() {
			var q = fold( input.value.trim() );
			var cls = classSelect ? classSelect.value : '';
			var active = !! ( q || cls );
			var sections = root.querySelectorAll( '[data-filter-group]' );
			var total = 0;
			var shown = 0;

			Array.prototype.forEach.call( sections, function ( section ) {
				var inClass = ! cls || cls === section.getAttribute( 'data-filter-group' );
				/* Only a real class has a searchable name. "Drafts" and "No
				   class" are the plugin's own words. */
				var groupName = section.getAttribute( 'data-filter-name' ) || '';
				var foldedGroup = fold( groupName );
				var rows = section.querySelectorAll( '[data-id]' );
				var visible = 0;

				Array.prototype.forEach.call( rows, function ( row ) {
					var data = rowData( row );
					var nameHit = false;
					var hits = [];
					var match = inClass;

					if ( match && q ) {
						nameHit = -1 !== ( data.foldedName + '\n' + foldedGroup ).indexOf( q );
						if ( ! nameHit ) {
							data.folded.forEach( function ( f, i ) {
								if ( -1 !== f[ 0 ].indexOf( q ) || -1 !== f[ 1 ].indexOf( q ) ) {
									hits.push( i );
								}
							} );
						}
						match = nameHit || hits.length > 0;
					}

					row.hidden = ! match;
					if ( match ) {
						visible++;
					}

					highlight( roleIn( row, 'item-title' ), data.title, match ? q : '' );
					if ( '' !== data.label ) {
						highlight( roleIn( row, 'item-label' ), data.label, match ? q : '' );
					}
					if ( '' !== data.chip ) {
						highlight( roleIn( row, 'item-chip' ), data.chip, match ? q : '' );
					}
					fillHitLine( roleIn( row, 'item-hit' ), data, match && q && ! nameHit ? hits : null, q );
				} );

				if ( '' !== groupName ) {
					highlight( roleIn( section, 'group-name' ), groupName, visible ? q : '' );
				}

				section.hidden = 0 === visible;
				shown += visible;
				total += rows.length;

				var count = roleIn( section, 'group-count' );
				if ( count ) {
					count.textContent = active && visible !== rows.length
						? fmt( t.filterOf, visible, rows.length, plural( rows.length ) )
						: fmt( t.filterAll, rows.length, plural( rows.length ) );
				}
			} );

			if ( clearBtn ) {
				clearBtn.hidden = ! input.value;
			}
			if ( classSelect ) {
				classSelect.classList.toggle( 'is-set', !! cls );
			}
			if ( summary ) {
				summary.hidden = ! ( active && shown > 0 );
				if ( ! summary.hidden && summaryText ) {
					summaryText.textContent = fmt( t.filterShowing, shown, total, plural( total ) );
				}
			}
			if ( filterEmpty ) {
				filterEmpty.hidden = ! ( active && 0 === shown );
			}

			writeUrl();
		}

		/* A class whose last set was deleted keeps an option that can only
		   ever show nothing, so the option goes with the group. */
		function refreshOptions() {
			if ( ! classSelect ) {
				return;
			}
			var options = classSelect.options;
			for ( var i = options.length - 1; i >= 0; i-- ) {
				var option = options[ i ];
				var value = option.value;
				if ( '' === value ) {
					continue;
				}
				var n = root.querySelectorAll( '[data-filter-group="' + value + '"] [data-id]' ).length;
				if ( 0 === n ) {
					if ( classSelect.value === value ) {
						classSelect.value = '';
					}
					option.remove();
					continue;
				}
				option.textContent = fmt( t.optionLabel, option.getAttribute( 'data-name' ), n );
			}
		}

		function refresh() {
			refreshOptions();
			applyFilter();

			// The last set is gone: back to the empty library, no reload.
			if ( ! root.querySelector( '[data-id]' ) ) {
				if ( head ) {
					head.classList.remove( 'tbtf-library-head--filter' );
				}
				[ bar, endLine, summary, filterEmpty ].forEach( function ( node ) {
					if ( node ) {
						node.hidden = true;
					}
				} );
				if ( libraryEmpty ) {
					libraryEmpty.hidden = false;
				}
			}
		}

		function clearSearch() {
			input.value = '';
			applyFilter();
			input.focus();
		}

		function reset() {
			input.value = '';
			if ( classSelect ) {
				classSelect.value = '';
			}
			applyFilter();
			input.focus();
		}

		function hasOption( value ) {
			return Array.prototype.some.call( classSelect.options, function ( o ) { return o.value === value; } );
		}

		function readUrl() {
			try {
				var params = new URLSearchParams( window.location.search );
				var q = params.get( FILTER_Q_PARAM );
				var cls = params.get( FILTER_CLASS_PARAM );
				if ( q ) {
					input.value = q;
				}
				// Only a class still on the page: a value no option carries
				// would silently select the first.
				if ( cls && classSelect && hasOption( cls ) ) {
					classSelect.value = cls;
				}
			} catch ( e ) {}
		}

		/* replaceState, never pushState: typing must not leave one history
		   entry per keystroke. Edit → Back lands on the same filtered view. */
		function writeUrl() {
			if ( ! window.history || ! window.history.replaceState ) {
				return;
			}
			try {
				var url = new URL( window.location.href );
				var q = input.value.trim();
				var cls = classSelect ? classSelect.value : '';
				if ( q ) {
					url.searchParams.set( FILTER_Q_PARAM, q );
				} else {
					url.searchParams.delete( FILTER_Q_PARAM );
				}
				if ( cls ) {
					url.searchParams.set( FILTER_CLASS_PARAM, cls );
				} else {
					url.searchParams.delete( FILTER_CLASS_PARAM );
				}
				if ( url.toString() !== window.location.href ) {
					window.history.replaceState( window.history.state, '', url.toString() );
				}
			} catch ( e ) {}
		}

		input.addEventListener( 'input', function () {
			// Client-side, so short: a fast typist filters once, not per key.
			window.clearTimeout( typing );
			typing = window.setTimeout( applyFilter, 80 );
		} );

		input.addEventListener( 'keydown', function ( e ) {
			// An empty field has nothing to clear, so Escape passes through.
			if ( 'Escape' === e.key && input.value ) {
				e.preventDefault();
				window.clearTimeout( typing );
				input.value = '';
				applyFilter();
			}
		} );

		if ( classSelect ) {
			classSelect.addEventListener( 'change', applyFilter );
		}

		document.addEventListener( 'keydown', function ( e ) {
			if ( '/' !== e.key || e.ctrlKey || e.metaKey || e.altKey ) {
				return;
			}
			if ( ( modal && ! modal.hidden ) || ( bar && bar.hidden ) ) {
				return;
			}
			var active = document.activeElement;
			var tag = active ? active.tagName : '';
			if ( 'INPUT' === tag || 'TEXTAREA' === tag || 'SELECT' === tag || ( active && active.isContentEditable ) ) {
				return;
			}
			e.preventDefault();
			input.focus();
		} );

		readUrl();
		applyFilter();

		return { refresh: refresh, clearSearch: clearSearch, reset: reset };
	}

	/* ------------------------------------------------------------------ *
	 * Builder
	 * ------------------------------------------------------------------ */

	function initBuilder( root ) {
		var $ = function ( role ) { return root.querySelector( '[data-role="' + role + '"]' ); };
		var initial = null;
		try {
			initial = JSON.parse( $( 'set-data' ).textContent );
		} catch ( e ) {}

		var errorBox = $( 'error' );
		var list = $( 'items' );
		var uid = 0;

		var state = {
			id: initial ? initial.id : 0,
			status: initial ? initial.status : '',
			url: initial ? initial.url : '',
			items: []
		};
		var dirty = false;
		var busy = false;

		/* ---------- Items ---------- */

		function newItem( data ) {
			data = data || {};
			return {
				key: ++uid,
				english: data.english || '',
				polish: data.polish || '',
				distractors: data.distractors || '',
				tiles: data.tiles || [],
				check: data.check || ( ( data.tiles || [] ).length ? 'ok' : 'empty' ),
				hand: data.hand || [],
				audio: data.audio || ( cfg.audioEnabled ? 'pending' : 'off' ),
				savedEnglish: data.audio ? data.english : null,
				savedAudio: data.audio || null,
				dom: null
			};
		}

		function markDirty() {
			dirty = true;
		}

		window.addEventListener( 'beforeunload', function ( e ) {
			if ( dirty ) {
				e.preventDefault();
				e.returnValue = t.confirmLeave;
				return t.confirmLeave;
			}
		} );

		/* ---------- Live tile preview (server-side tokenize) ---------- */

		var pending = {};
		var previewTimer = 0;

		function queuePreview( item ) {
			pending[ item.key ] = item;
			clearTimeout( previewTimer );
			previewTimer = setTimeout( flushPreview, 280 );
		}

		function flushPreview() {
			var batch = Object.keys( pending ).map( function ( k ) { return pending[ k ]; } );
			pending = {};
			if ( ! batch.length ) {
				return;
			}
			var sent = batch.map( function ( item ) {
				return { english: item.english, distractors: item.distractors };
			} );
			api( 'POST', 'tiles', { items: sent } ).then( function ( res ) {
				batch.forEach( function ( item, i ) {
					// A newer edit is already queued: its own answer will follow.
					if ( ! res[ i ] || item.english !== sent[ i ].english || item.distractors !== sent[ i ].distractors ) {
						return;
					}
					item.tiles = res[ i ].tiles || [];
					item.check = res[ i ].check || 'empty';
					item.hand = res[ i ].distractors || [];
					renderPreview( item );
				} );
			} ).catch( function () {} );
		}

		/* ---------- Rows ---------- */

		function audioLabel( item ) {
			return {
				ready: t.audioReady,
				pending: t.audioPending,
				failed: t.audioFailed,
				off: t.audioOff
			}[ item.audio ] || '';
		}

		function buildRow( item ) {
			var d = {};
			d.n = el( 'span', { className: 'tbtf-item-n' } );
			d.handle = el( 'span', { className: 'tbtf-item-handle', title: t.dragHandle, 'aria-hidden': 'true', draggable: 'true' }, [ '⋮⋮' ] );
			d.up = el( 'button', { type: 'button', className: 'tbtf-item-icon', 'aria-label': t.moveUp, title: t.moveUp, onclick: function () { move( item, -1 ); } }, [ '↑' ] );
			d.down = el( 'button', { type: 'button', className: 'tbtf-item-icon', 'aria-label': t.moveDown, title: t.moveDown, onclick: function () { move( item, 1 ); } }, [ '↓' ] );
			d.x = el( 'button', {
				type: 'button',
				className: 'tbtf-item-icon tbtf-item-x',
				'aria-label': t.removePhrase,
				title: t.removePhrase,
				onclick: function () { removeItem( item ); }
			}, [ '×' ] );
			d.audio = el( 'span', { className: 'tbtf-audio' } );

			var id = 'tbtf-i' + item.key;
			d.en = el( 'input', { type: 'text', className: 'tbtf-input tbtf-input--phrase', id: id + '-en', lang: 'en', maxlength: '200', placeholder: t.enPlaceholder, autocomplete: 'off' } );
			d.pl = el( 'input', { type: 'text', className: 'tbtf-input', id: id + '-pl', lang: 'pl', maxlength: '200', placeholder: t.plPlaceholder, autocomplete: 'off' } );
			d.d = el( 'input', { type: 'text', className: 'tbtf-input', id: id + '-d', lang: 'en', maxlength: '200', placeholder: t.dPlaceholder, autocomplete: 'off' } );
			d.en.value = item.english;
			d.pl.value = item.polish;
			d.d.value = item.distractors;

			d.en.addEventListener( 'input', function () {
				item.english = d.en.value;
				if ( item.savedEnglish !== null ) {
					item.audio = item.english.trim() === item.savedEnglish ? item.savedAudio : ( cfg.audioEnabled ? 'pending' : 'off' );
					renderAudio( item );
				}
				markDirty();
				queuePreview( item );
			} );
			d.pl.addEventListener( 'input', function () {
				item.polish = d.pl.value;
				markDirty();
			} );
			d.d.addEventListener( 'input', function () {
				item.distractors = d.d.value;
				markDirty();
				queuePreview( item );
			} );

			d.tiles = el( 'div', { className: 'tbtf-tiles', 'aria-live': 'polite' } );
			d.check = el( 'p', { className: 'tbtf-tiles-note' } );

			var li = el( 'li', { className: 'tbtf-item' }, [
				el( 'div', { className: 'tbtf-item-head' }, [ d.handle, d.n, d.audio, el( 'span', { className: 'tbtf-item-spacer' } ), d.up, d.down, d.x ] ),
				el( 'div', { className: 'tbtf-item-grid' }, [
					el( 'div', { className: 'tbtf-item-field' }, [ el( 'label', { className: 'tbtf-mini-label', for: id + '-en', text: t.english } ), d.en ] ),
					el( 'div', { className: 'tbtf-item-field' }, [ el( 'label', { className: 'tbtf-mini-label', for: id + '-pl', text: t.polish } ), d.pl ] ),
					el( 'div', { className: 'tbtf-item-field' }, [ el( 'label', { className: 'tbtf-mini-label', for: id + '-d', text: t.distractors } ), d.d ] )
				] ),
				el( 'div', { className: 'tbtf-item-preview' }, [ el( 'span', { className: 'tbtf-mini-label', text: t.tilesLabel } ), d.tiles, d.check ] )
			] );

			setupDrag( li, d.handle, item );
			item.dom = d;
			item.li = li;
			renderPreview( item );
			renderAudio( item );
			return li;
		}

		function renderAudio( item ) {
			var d = item.dom;
			d.audio.textContent = audioLabel( item );
			d.audio.className = 'tbtf-audio tbtf-audio--' + item.audio;
		}

		function renderPreview( item ) {
			var d = item.dom;
			d.tiles.innerHTML = '';
			if ( ! item.tiles.length ) {
				d.tiles.appendChild( el( 'span', { className: 'tbtf-tiles-empty', text: t.tilesEmpty } ) );
			}
			item.tiles.forEach( function ( word ) {
				d.tiles.appendChild( el( 'span', { className: 'tbtf-tile-chip', lang: 'en', text: word } ) );
			} );
			var mode = $( 'mode' ).value;
			var count = parseInt( $( 'count' ).value, 10 ) || 0;
			// Long phrases get no extra words in the game; the teacher's
			// typed words stay in the field and return if it is shortened.
			if ( item.tiles.length && count > 0 && item.check !== 'no_extras' ) {
				if ( mode === 'hand' && item.hand.length ) {
					item.hand.slice( 0, count ).forEach( function ( word ) {
						d.tiles.appendChild( el( 'span', { className: 'tbtf-tile-chip tbtf-tile-chip--extra', lang: 'en', text: word } ) );
					} );
				} else {
					d.tiles.appendChild( el( 'span', { className: 'tbtf-tiles-empty', text: '+ ' + count + ' · ' + t.fromBranch } ) );
				}
			}
			d.check.className = 'tbtf-tiles-note';
			d.check.textContent = '';
			if ( item.check === 'no_extras' ) {
				d.check.textContent = fmt( t.tilesNoExtras, item.tiles.length );
				d.check.className += ' tbtf-tiles-note--info';
			} else if ( item.check === 'long' ) {
				d.check.textContent = fmt( t.tilesLong, cfg.maxTiles );
				d.check.className += ' tbtf-tiles-note--error';
			}
			d.check.hidden = ! d.check.textContent;
		}

		function renumber() {
			state.items.forEach( function ( item, i ) {
				item.dom.n.textContent = fmt( t.phraseN, i + 1 );
				item.dom.up.disabled = i === 0;
				item.dom.down.disabled = i === state.items.length - 1;
			} );
		}

		function renderAll() {
			list.innerHTML = '';
			state.items.forEach( function ( item ) {
				list.appendChild( item.li || buildRow( item ) );
			} );
			renumber();
		}

		function addItem( data, focus ) {
			var item = newItem( data );
			state.items.push( item );
			list.appendChild( buildRow( item ) );
			renumber();
			if ( focus ) {
				item.dom.en.focus();
			}
			return item;
		}

		function isBlank( item ) {
			return ! item.english.trim() && ! item.polish.trim() && ! item.distractors.trim();
		}

		function removeItem( item ) {
			if ( ! isBlank( item ) && ! window.confirm( t.confirmRemove ) ) {
				return;
			}
			state.items = state.items.filter( function ( it ) { return it !== item; } );
			item.li.remove();
			if ( ! state.items.length ) {
				addItem( null, false );
			}
			renumber();
			markDirty();
		}

		function move( item, delta ) {
			var i = state.items.indexOf( item );
			var j = i + delta;
			if ( j < 0 || j >= state.items.length ) {
				return;
			}
			state.items.splice( i, 1 );
			state.items.splice( j, 0, item );
			renderAll();
			( delta < 0 ? item.dom.up : item.dom.down ).focus();
			markDirty();
		}

		/* Drag by the handle (desktop). Touch screens use the arrows. */
		var dragging = null;
		function setupDrag( li, handle, item ) {
			handle.addEventListener( 'dragstart', function ( e ) {
				dragging = item;
				li.classList.add( 'is-dragging' );
				e.dataTransfer.effectAllowed = 'move';
				try {
					e.dataTransfer.setData( 'text/plain', '' );
					e.dataTransfer.setDragImage( li, 20, 20 );
				} catch ( err ) {}
			} );
			handle.addEventListener( 'dragend', function () {
				li.classList.remove( 'is-dragging' );
				dragging = null;
			} );
			li.addEventListener( 'dragover', function ( e ) {
				if ( ! dragging || dragging === item ) {
					return;
				}
				e.preventDefault();
				var rect = li.getBoundingClientRect();
				var after = e.clientY > rect.top + rect.height / 2;
				var from = state.items.indexOf( dragging );
				state.items.splice( from, 1 );
				var to = state.items.indexOf( item ) + ( after ? 1 : 0 );
				state.items.splice( to, 0, dragging );
				list.insertBefore( dragging.li, after ? li.nextSibling : li );
				renumber();
				markDirty();
			} );
		}

		/* ---------- Paste box ---------- */

		function parsePaste( text ) {
			return String( text || '' ).split( /\r?\n/ ).map( function ( line ) {
				var parts = line.split( '|' ).map( function ( p ) { return p.trim(); } );
				return {
					english: parts[ 0 ] || '',
					polish: parts[ 1 ] || '',
					distractors: parts.slice( 2 ).join( ', ' ).replace( /^[,\s]+|[,\s]+$/g, '' )
				};
			} ).filter( function ( row ) {
				return row.english || row.polish;
			} );
		}

		$( 'paste-add' ).addEventListener( 'click', function () {
			var rows = parsePaste( $( 'paste' ).value );
			var msg = $( 'paste-msg' );
			if ( ! rows.length ) {
				msg.textContent = t.pasteNone;
				return;
			}
			// Replace the empty starter rows rather than leaving gaps above.
			state.items.filter( isBlank ).forEach( function ( item ) {
				item.li.remove();
			} );
			state.items = state.items.filter( function ( item ) { return ! isBlank( item ); } );
			rows.forEach( function ( row ) {
				queuePreview( addItem( row, false ) );
			} );
			renumber();
			markDirty();
			$( 'paste' ).value = '';
			msg.textContent = fmt( t.pasteAdded, rows.length );
		} );

		$( 'add' ).addEventListener( 'click', function () {
			addItem( null, true );
			markDirty();
		} );

		/* ---------- Details ---------- */

		[ 'title', 'label' ].forEach( function ( role ) {
			$( role ).addEventListener( 'input', markDirty );
		} );
		$( 'pace' ).addEventListener( 'change', markDirty );
		[ 'mode', 'count' ].forEach( function ( role ) {
			$( role ).addEventListener( 'change', function () {
				markDirty();
				state.items.forEach( renderPreview );
			} );
		} );

		var classInput = $( 'class' );
		var classId = $( 'class-id' );
		var lessonWrap = $( 'lesson-wrap' );
		var lessonSel = $( 'lesson' );

		function resolveClass() {
			var name = classInput.value.trim();
			var match = null;
			Array.prototype.forEach.call( document.querySelectorAll( '#tbtf-class-list option' ), function ( opt ) {
				if ( ! match && opt.value === name ) {
					match = opt;
				}
			} );
			$( 'class-hint' ).hidden = ! name || !! match;
			var id = match ? match.getAttribute( 'data-id' ) : '';
			if ( id === classId.value ) {
				return;
			}
			classId.value = id;
			lessonWrap.hidden = ! id;
			lessonSel.innerHTML = '';
			if ( ! id ) {
				return;
			}
			lessonSel.disabled = true;
			api( 'GET', 'classes/' + id + '/lessons' ).then( function ( lessons ) {
				lessonSel.innerHTML = '';
				( lessons || [] ).forEach( function ( lesson ) {
					lessonSel.appendChild( el( 'option', { value: String( lesson.id ), text: lesson.title } ) );
				} );
				lessonSel.appendChild( el( 'option', { value: '0', text: t.noLesson } ) );
				lessonSel.disabled = false;
			} ).catch( function ( err ) {
				lessonSel.disabled = false;
				showError( errorBox, err.message );
			} );
		}

		if ( classInput ) {
			classInput.addEventListener( 'input', function () {
				markDirty();
				resolveClass();
			} );
			classInput.addEventListener( 'change', resolveClass );
			lessonSel.addEventListener( 'change', markDirty );
		}

		/* ---------- Save / publish ---------- */

		function validate() {
			if ( ! $( 'title' ).value.trim() ) {
				$( 'title' ).focus();
				return t.needTitle;
			}
			var filled = state.items.filter( function ( item ) { return ! isBlank( item ); } );
			if ( ! filled.length ) {
				return t.noItems;
			}
			if ( filled.length > cfg.maxItems ) {
				return fmt( t.tooManyItems, cfg.maxItems );
			}
			for ( var i = 0; i < state.items.length; i++ ) {
				var item = state.items[ i ];
				if ( isBlank( item ) ) {
					continue;
				}
				if ( ! item.english.trim() ) {
					item.dom.en.focus();
					return fmt( t.missingEn, i + 1 );
				}
				if ( ! item.polish.trim() ) {
					item.dom.pl.focus();
					return fmt( t.missingPl, i + 1 );
				}
				if ( item.check === 'long' ) {
					item.dom.en.focus();
					return fmt( t.tooLong, i + 1 );
				}
			}
			return '';
		}

		function payload( status ) {
			return {
				id: state.id || 0,
				title: $( 'title' ).value,
				label: $( 'label' ).value,
				status: status,
				pace_default: $( 'pace' ).value,
				distractor_mode: $( 'mode' ).value,
				distractor_count: parseInt( $( 'count' ).value, 10 ) || 0,
				class_id: classId ? parseInt( classId.value, 10 ) || 0 : 0,
				lesson_id: classId && classId.value && lessonSel ? parseInt( lessonSel.value, 10 ) || 0 : 0,
				items: state.items.filter( function ( item ) { return ! isBlank( item ); } ).map( function ( item ) {
					return { english: item.english, polish: item.polish, distractors: item.distractors };
				} )
			};
		}

		function setBusy( on ) {
			busy = on;
			[ 'save', 'publish', 'unpublish' ].forEach( function ( role ) {
				$( role ).disabled = on;
			} );
		}

		function save( status ) {
			if ( busy ) {
				return;
			}
			showError( errorBox, '' );
			var problem = validate();
			if ( problem ) {
				showError( errorBox, problem );
				return;
			}
			setBusy( true );
			$( 'saved-msg' ).textContent = t.saving;

			api( 'POST', 'sets', payload( status ) ).then( function ( res ) {
				var wasLive = state.status === 'published';
				state.id = res.id;
				state.status = res.status;
				state.url = res.url;

				// The server's list is the saved one: rebuild the rows from it so
				// tiles and audio status are exactly what was stored.
				state.items = ( res.items || [] ).map( newItem );
				if ( ! state.items.length ) {
					state.items.push( newItem() );
				}
				renderAll();
				dirty = false;

				if ( window.history && window.history.replaceState && cfg.editParam ) {
					var u = new URL( window.location.href );
					u.searchParams.delete( 'tbtf_new' );
					u.searchParams.set( cfg.editParam, String( res.id ) );
					window.history.replaceState( null, '', u.toString() );
				}

				var msg = res.status === 'published' ? ( wasLive ? t.savedLive : t.published ) : t.savedDraft;
				if ( ! res.url ) {
					msg = t.noPlayerPage;
				}
				if ( res.status === 'published' && res.audioFailed ) {
					msg += ' ' + fmt( t.audioMissing, res.audioFailed );
				}
				$( 'saved-msg' ).textContent = msg;
				renderState();
				// The first publish brings the share panel up: bring it into view.
				if ( ! wasLive && res.status === 'published' && ! $( 'share' ).hidden ) {
					$( 'share' ).scrollIntoView( { behavior: 'smooth', block: 'center' } );
				}
			} ).catch( function ( err ) {
				$( 'saved-msg' ).textContent = '';
				showError( errorBox, err.message );
			} ).then( function () {
				setBusy( false );
			} );
		}

		function renderState() {
			var live = state.status === 'published';
			var line = $( 'state-line' );
			line.textContent = ! state.id ? t.stateNew : ( live ? t.stateLive : t.stateDraft );
			// Save draft is for drafts only; once live, the primary button saves
			// the changes and keeps the set published (as Drill's refreshApprove()).
			$( 'save' ).hidden = live;
			$( 'publish' ).textContent = live ? t.saveChanges : t.publish;
			$( 'unpublish' ).hidden = ! live;

			var preview = $( 'preview' );
			preview.hidden = ! state.url;
			if ( state.url ) {
				preview.href = state.url;
			}

			var share = $( 'share' );
			share.hidden = ! live || ! state.url;
			$( 'another-row' ).hidden = share.hidden;
			if ( live && state.url ) {
				$( 'share-url' ).value = state.url;
				$( 'share-open' ).href = state.url;
				drawQr( $( 'share-qr' ), state.url );
			}
		}

		$( 'save' ).addEventListener( 'click', function () {
			save( 'draft' );
		} );
		$( 'publish' ).addEventListener( 'click', function () {
			save( 'published' );
		} );
		$( 'unpublish' ).addEventListener( 'click', function () {
			if ( window.confirm( t.unpublishConfirm ) ) {
				save( 'draft' );
			}
		} );
		$( 'share-copy' ).addEventListener( 'click', function ( e ) {
			copyText( $( 'share-url' ).value, e.currentTarget );
		} );
		$( 'share-url' ).addEventListener( 'focus', function ( e ) {
			e.target.select();
		} );

		/* ---------- Start ---------- */

		if ( initial && initial.items && initial.items.length ) {
			initial.items.forEach( function ( data ) {
				state.items.push( newItem( data ) );
			} );
		} else {
			state.items.push( newItem() );
		}
		renderAll();
		renderState();
	}

	function boot() {
		var library = document.querySelector( '.tbtf-teacher [data-role="library"]' );
		if ( library ) {
			initLibrary( library );
		}
		var builder = document.querySelector( '.tbtf-teacher [data-role="builder"]' );
		if ( builder ) {
			initBuilder( builder );
		}
	}

	if ( document.readyState === 'loading' ) {
		document.addEventListener( 'DOMContentLoaded', boot );
	} else {
		boot();
	}
} )();
