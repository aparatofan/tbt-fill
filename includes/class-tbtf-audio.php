<?php
/**
 * ElevenLabs text-to-speech for the English phrases, cached as MP3 files.
 *
 * Server-side only, the way TBT Flashcards does it: PHP calls ElevenLabs, the
 * MP3 lands in wp-content/uploads/tbt-fill/audio/{hash}.mp3, and the player
 * only ever receives that file's URL. The API key never reaches the browser
 * and no route returns it.
 *
 * Key and voice: Fill's own settings first, else TBT Flashcards' (read, never
 * written): the option tbt_fc_elevenlabs_api_key and the constants
 * TBT_FC_ELEVENLABS_VOICE_ID / TBT_FC_ELEVENLABS_MODEL_ID. Defaults match
 * Flashcards: model eleven_turbo_v2_5, language_code "en", voice Ana-Rita3.
 *
 * The hash covers text + voice + model + language, so changing any of them
 * makes a fresh MP3 on the next publish. Files are shared by hash: the same
 * phrase in two sets costs one request.
 */

defined( 'ABSPATH' ) || exit;

class TBTF_Audio {

	/** Flashcards' voice, "Ana-Rita3". */
	const DEFAULT_VOICE = 'dPKFsZN0BnPRUfVI2DUW';

	const DEFAULT_MODEL = 'eleven_turbo_v2_5';

	/** Locks pronunciation to English however a word is spelled. */
	const LANGUAGE = 'en';

	const ENDPOINT = 'https://api.elevenlabs.io/v1/text-to-speech/';

	/** ElevenLabs sound effects, for the end-of-round cheer. */
	const SFX_ENDPOINT = 'https://api.elevenlabs.io/v1/sound-generation';

	/** What the end-of-round cheer should sound like. Changing it makes a new file. */
	const CHEER_PROMPT = 'A small happy group of children and adults cheering "hooray!" and clapping enthusiastically, short joyful celebration';

	const CHEER_SECONDS = 4;

	/** Seconds one ElevenLabs request may take. */
	const TIMEOUT = 30;

	/** Most phrases generated in one save, so a request cannot run for ever. */
	const MAX_PER_REQUEST = 40;

	/** Status values the builder shows. */
	const READY   = 'ready';
	const PENDING = 'pending';
	const FAILED  = 'failed';
	const OFF     = 'off';

	/**
	 * The key in use, or ''.
	 *
	 * @return string
	 */
	public static function api_key() {
		// TBT → AI Keys (TBT Hub 1.7.0+): Fill's own ElevenLabs key there wins,
		// so Fill's audio is paid and counted separately (1.10.0).
		if ( class_exists( 'TBT_AI' ) && '' !== TBT_AI::audio_key( 'fill' ) ) {
			return TBT_AI::audio_key( 'fill' );
		}
		$own = trim( (string) get_option( 'tbtf_elevenlabs_api_key', '' ) );
		if ( '' !== $own ) {
			return $own;
		}
		return trim( (string) get_option( 'tbt_fc_elevenlabs_api_key', '' ) );
	}

	/**
	 * Where the key comes from: 'hub', 'own', 'flashcards' or ''.
	 *
	 * @return string
	 */
	public static function key_source() {
		if ( class_exists( 'TBT_AI' ) && '' !== TBT_AI::audio_key( 'fill' ) ) {
			return 'hub';
		}
		if ( '' !== trim( (string) get_option( 'tbtf_elevenlabs_api_key', '' ) ) ) {
			return 'own';
		}
		return '' !== trim( (string) get_option( 'tbt_fc_elevenlabs_api_key', '' ) ) ? 'flashcards' : '';
	}

	public static function enabled() {
		return '' !== self::api_key();
	}

	/**
	 * @return string
	 */
	public static function voice_id() {
		$own = trim( (string) get_option( 'tbtf_elevenlabs_voice_id', '' ) );
		if ( '' !== $own ) {
			return $own;
		}
		return defined( 'TBT_FC_ELEVENLABS_VOICE_ID' ) ? (string) TBT_FC_ELEVENLABS_VOICE_ID : self::DEFAULT_VOICE;
	}

	/**
	 * @return string
	 */
	public static function model() {
		$own = trim( (string) get_option( 'tbtf_elevenlabs_model', '' ) );
		if ( '' !== $own ) {
			return $own;
		}
		return defined( 'TBT_FC_ELEVENLABS_MODEL_ID' ) ? (string) TBT_FC_ELEVENLABS_MODEL_ID : self::DEFAULT_MODEL;
	}

	/**
	 * Hash of everything the MP3 depends on.
	 *
	 * @param string $text English phrase.
	 * @return string 32 hex characters.
	 */
	public static function hash( $text ) {
		return md5( (string) $text . '|' . self::voice_id() . '|' . self::model() . '|' . self::LANGUAGE );
	}

	/**
	 * The cache directory, created on first use, or '' if it cannot be.
	 *
	 * @return string
	 */
	public static function dir() {
		static $cached = null;
		if ( null !== $cached ) {
			return $cached;
		}
		$cached  = '';
		$uploads = wp_upload_dir( null, false );
		if ( ! empty( $uploads['error'] ) ) {
			return '';
		}
		$dir = trailingslashit( $uploads['basedir'] ) . 'tbt-fill/audio';
		if ( ! is_dir( $dir ) && ! wp_mkdir_p( $dir ) ) {
			return '';
		}
		$index = $dir . '/index.php';
		if ( ! file_exists( $index ) ) {
			@file_put_contents( $index, "<?php\n// Silence is golden.\n" ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		}
		$cached = $dir;
		return $dir;
	}

	/**
	 * Public URL of a cached file.
	 *
	 * @param string $file Filename.
	 * @return string
	 */
	public static function url( $file ) {
		$uploads = wp_upload_dir( null, false );
		return trailingslashit( $uploads['baseurl'] ) . 'tbt-fill/audio/' . rawurlencode( (string) $file );
	}

	/**
	 * Is this item's MP3 current and on disk?
	 *
	 * @param object $item Item row.
	 * @return bool
	 */
	public static function is_ready( $item ) {
		if ( empty( $item->audio_file ) || empty( $item->audio_hash ) ) {
			return false;
		}
		if ( ! hash_equals( self::hash( $item->english ), (string) $item->audio_hash ) ) {
			return false;
		}
		$dir = self::dir();
		return '' !== $dir && is_file( $dir . '/' . basename( (string) $item->audio_file ) );
	}

	/**
	 * The player's URL for an item, or '' to play nothing.
	 *
	 * @param object $item Item row.
	 * @return string
	 */
	public static function item_url( $item ) {
		return self::is_ready( $item ) ? self::url( basename( (string) $item->audio_file ) ) : '';
	}

	/**
	 * What the builder shows next to a phrase.
	 *
	 * Not ready on a published set means publishing already tried and failed.
	 *
	 * @param object $item      Item row.
	 * @param bool   $published Is the set published?
	 * @return string One of the status constants.
	 */
	public static function status( $item, $published ) {
		if ( self::is_ready( $item ) ) {
			return self::READY;
		}
		if ( ! self::enabled() ) {
			return self::OFF;
		}
		return $published ? self::FAILED : self::PENDING;
	}

	/**
	 * Make sure every phrase of a set has current audio. Failures are recorded
	 * (the item keeps no audio) and never stop the rest.
	 *
	 * @param int $set_id Set ID.
	 * @return int Phrases still without audio.
	 */
	public static function generate_for_set( $set_id ) {
		if ( ! self::enabled() ) {
			return 0;
		}
		$missing = 0;
		$made    = 0;
		foreach ( TBTF_DB::get_items( $set_id ) as $item ) {
			if ( self::is_ready( $item ) ) {
				continue;
			}
			if ( $made >= self::MAX_PER_REQUEST ) {
				++$missing;
				continue;
			}
			++$made;
			$file = self::ensure_file( (string) $item->english );
			if ( '' === $file ) {
				TBTF_DB::set_item_audio( (int) $item->id, null, null );
				++$missing;
			} else {
				TBTF_DB::set_item_audio( (int) $item->id, $file, self::hash( $item->english ) );
			}
		}
		return $missing;
	}

	/**
	 * The cached file for a phrase, generating it if needed.
	 *
	 * @param string $text English phrase.
	 * @return string Filename, or '' on failure.
	 */
	public static function ensure_file( $text ) {
		$text = trim( (string) $text );
		$dir  = self::dir();
		if ( '' === $text || '' === $dir ) {
			return '';
		}
		$file = self::hash( $text ) . '.mp3';
		$path = $dir . '/' . $file;
		if ( is_file( $path ) && filesize( $path ) > 0 ) {
			return $file;
		}

		$body = self::request( $text );
		if ( '' === $body ) {
			return '';
		}
		return false === @file_put_contents( $path, $body ) ? '' : $file; // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
	}

	/**
	 * The end-of-round cheer's filename: one file for the whole site.
	 *
	 * @return string
	 */
	private static function cheer_file() {
		return 'cheer-' . md5( self::CHEER_PROMPT . '|' . self::CHEER_SECONDS ) . '.mp3';
	}

	/**
	 * The cheer's URL if it has been made, else ''. Never generates: students
	 * must not wait on ElevenLabs. The game falls back to applause it makes
	 * itself.
	 *
	 * @return string
	 */
	public static function cheer_url() {
		$dir = self::dir();
		if ( '' === $dir || ! is_file( $dir . '/' . self::cheer_file() ) ) {
			return '';
		}
		return self::url( self::cheer_file() );
	}

	/**
	 * Make the cheer once, with ElevenLabs' sound-effects endpoint. Called
	 * when a set is published. After a failure it waits an hour before the
	 * next try, so a key without sound-effects access does not slow every save.
	 *
	 * @return bool Whether the file exists now.
	 */
	public static function ensure_cheer() {
		$key = self::api_key();
		$dir = self::dir();
		if ( '' === $key || '' === $dir ) {
			return false;
		}
		$path = $dir . '/' . self::cheer_file();
		if ( is_file( $path ) && filesize( $path ) > 0 ) {
			return true;
		}
		if ( get_transient( 'tbtf_cheer_failed' ) ) {
			return false;
		}
		$response = wp_remote_post(
			self::SFX_ENDPOINT,
			array(
				'timeout' => self::TIMEOUT,
				'headers' => array(
					'xi-api-key'   => $key,
					'Content-Type' => 'application/json',
					'Accept'       => 'audio/mpeg',
				),
				'body'    => wp_json_encode(
					array(
						'text'             => self::CHEER_PROMPT,
						'duration_seconds' => self::CHEER_SECONDS,
						'prompt_influence' => 0.4,
					)
				),
			)
		);
		self::log(
			self::CHEER_PROMPT,
			! is_wp_error( $response ) && 200 === (int) wp_remote_retrieve_response_code( $response ),
			is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response )
		);
		$ok = ! is_wp_error( $response )
			&& 200 === (int) wp_remote_retrieve_response_code( $response )
			&& strlen( (string) wp_remote_retrieve_body( $response ) ) > 0
			&& false !== @file_put_contents( $path, (string) wp_remote_retrieve_body( $response ) ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
		if ( ! $ok ) {
			set_transient( 'tbtf_cheer_failed', 1, HOUR_IN_SECONDS );
		}
		return $ok;
	}

	/**
	 * Count one ElevenLabs call (characters sent) in TBT → AI Keys → Spend.
	 * A no-op without TBT Hub 1.7.0+ (1.10.0).
	 */
	private static function log( $text, $ok, $code ) {
		if ( class_exists( 'TBT_AI' ) ) {
			TBT_AI::log_audio( 'fill', mb_strlen( (string) $text, 'UTF-8' ), (bool) $ok, (int) $code, $ok ? '' : 'ElevenLabs HTTP ' . (int) $code );
		}
	}

	/**
	 * One ElevenLabs call. Same request shape and voice settings as Flashcards.
	 *
	 * @param string $text English phrase.
	 * @return string MP3 bytes, or '' on any failure.
	 */
	private static function request( $text ) {
		$key = self::api_key();
		if ( '' === $key ) {
			return '';
		}
		$response = wp_remote_post(
			self::ENDPOINT . rawurlencode( self::voice_id() ),
			array(
				'timeout' => self::TIMEOUT,
				'headers' => array(
					'xi-api-key'   => $key,
					'Content-Type' => 'application/json',
					'Accept'       => 'audio/mpeg',
				),
				'body'    => wp_json_encode(
					array(
						'text'           => $text,
						'model_id'       => self::model(),
						'language_code'  => self::LANGUAGE,
						'voice_settings' => array(
							'stability'         => 0.6,
							'similarity_boost'  => 0.75,
							'style'             => 0.0,
							'use_speaker_boost' => true,
						),
					)
				),
			)
		);
		if ( is_wp_error( $response ) ) {
			self::log( $text, false, 0 );
			return '';
		}
		$code = (int) wp_remote_retrieve_response_code( $response );
		$body = (string) wp_remote_retrieve_body( $response );
		$ok   = 200 === $code && strlen( $body ) > 0;
		self::log( $text, $ok, $code );
		return $ok ? $body : '';
	}
}
