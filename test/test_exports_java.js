// test_exports_java.js — Java/Kotlin exports: tiers from API markers, libraries from modules, the import join and who-uses credits
// Copyright (c) 2026 Andrew Schulman
// https://github.com/aschulman42-cell/code-exam
// Co-authored with Claude (Claude Code).
// Licensed under the Apache License, Version 2.0; see LICENSE.
/**
 * test_exports_java.js — exports-catalog-beyond-python (2026-12-26): the second
 * language of the export catalog. What a Java or Kotlin codebase marks as its
 * API (@UnstableApi, @RestrictTo, javadoc @hide, @Stable ...), read per type;
 * a library named from a Gradle module or a package root; an import joined to
 * a type, a nested type or a statically imported member; who-uses credits.
 * The Python tests (test_whousedby.js, test_catalog.js, test_imports*.js) are
 * the guard that none of this changed Python.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  extractJavaExports, buildJavaJoinContext, classifyJavaImport, javaCatalogEntries,
  classifyJavaAgainstCatalog, javaCatalogIndex, annotateUsedByJava, JAVA_MARKING_MIN,
} from '../src/core/exports-java.js';
import { extractImports } from '../src/core/imports.js';
import {
  buildCatalogEntry, mergeCatalog, annotateUsedBy, forgetUser, carriedUsers, whoUsesSnapshot,
  exportNames, creditIndex, CATALOG_VERSION,
} from '../src/core/import-join.js';

const CE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A stand-in for a loaded index: the extractors read `fileLines` and nothing else. */
function fakeIndex(files, indexPath = '.fake') {
  const fileLines = new Map();
  for (const [fp, text] of Object.entries(files)) fileLines.set(fp, text.split('\n'));
  return { fileLines, indexPath, files: new Set(Object.keys(files)) };
}

const cls = (pkg, body) => `package ${pkg};\n\n${body}\n`;

/** A library that marks its unstable API the way media3 does: three marked types, so the convention holds. */
function markedLib() {
  return {
    'lib/common/src/main/java/com/acme/media/common/Player.java': cls('com.acme.media.common',
      '/** The player. */\npublic interface Player {\n  int STATE_IDLE = 1;\n  void play();\n  interface Listener {\n    void onEvent();\n  }\n  final class Events {\n  }\n}'),
    'lib/common/src/main/java/com/acme/media/common/MediaItem.java': cls('com.acme.media.common',
      'public final class MediaItem {\n  public static final MediaItem EMPTY = null;\n  public static MediaItem fromUri(String uri) { return null; }\n}'),
    'lib/common/src/main/java/com/acme/media/common/util/Log.java': cls('com.acme.media.common.util',
      'import com.acme.media.common.annotation.UnstableApi;\n\n/** Logging. */\n@UnstableApi\npublic final class Log {\n  public static void d(String tag) {}\n}'),
    'lib/common/src/main/java/com/acme/media/common/util/GlUtil.java': cls('com.acme.media.common.util',
      '@UnstableApi\npublic final class GlUtil {\n}'),
    'lib/common/src/main/java/com/acme/media/common/util/Clock.java': cls('com.acme.media.common.util',
      '@UnstableApi public interface Clock {\n}'),
    'lib/common/src/main/java/com/acme/media/common/util/Hidden.java': cls('com.acme.media.common.util',
      '@RestrictTo(\n    LIBRARY_GROUP)\npublic final class Hidden {\n}'),
    'lib/common/src/main/java/com/acme/media/common/util/PackagePrivate.java': cls('com.acme.media.common.util',
      'final class PackagePrivate {\n}'),
    'lib/common/src/main/java/com/acme/media/common/internal/Guts.java': cls('com.acme.media.common.internal',
      'public final class Guts {\n}'),
    'lib/common/src/test/java/com/acme/media/common/PlayerTest.java': cls('com.acme.media.common',
      'import com.acme.media.common.util.Log;\n\npublic class PlayerTest {\n}'),
    'lib/ui/src/main/java/com/acme/media/ui/PlayerView.java': cls('com.acme.media.ui',
      'import com.acme.media.common.Player;\nimport com.acme.media.common.util.Log;\nimport static com.acme.media.common.Player.STATE_IDLE;\n\npublic class PlayerView {\n}'),
    'demos/main/src/main/java/com/acme/media/demo/MainActivity.java': cls('com.acme.media.demo',
      'import com.acme.media.common.MediaItem;\nimport com.acme.media.common.Player;\nimport com.acme.media.common.util.GlUtil;\nimport com.acme.media.ui.PlayerView;\n\npublic class MainActivity {\n}'),
  };
}

describe('Java exports: what the code marks as its API', () => {
  it('an unmarked public type is declared where the code marks the rest; a marked one is restricted and names its marker', () => {
    const x = extractJavaExports(fakeIndex(markedLib()));
    const t = (fq) => x.types.get(fq);
    assert.equal(x.convention.kind, 'restricting');
    assert.ok(x.convention.marked >= JAVA_MARKING_MIN);
    assert.equal(t('com.acme.media.common.Player').tier, 'declared');
    assert.equal(t('com.acme.media.common.MediaItem').tier, 'declared');
    assert.equal(t('com.acme.media.common.util.Log').tier, 'restricted');
    assert.equal(t('com.acme.media.common.util.Log').marker, '@UnstableApi');
    assert.equal(t('com.acme.media.common.util.Clock').marker, '@UnstableApi', 'an annotation on the declaration line itself');
    assert.equal(t('com.acme.media.common.util.Hidden').marker, '@RestrictTo', 'an annotation whose arguments run onto a second line');
  });

  it('a type in an "internal" package is restricted, a package-private one is not an export, a test source set provides nothing', () => {
    const x = extractJavaExports(fakeIndex(markedLib()));
    assert.equal(x.types.get('com.acme.media.common.internal.Guts').marker, 'internal package');
    assert.equal(x.types.get('com.acme.media.common.internal.Guts').tier, 'restricted');
    assert.equal(x.types.get('com.acme.media.common.util.PackagePrivate').tier, null);
    assert.equal(x.types.get('com.acme.media.common.util.PackagePrivate').pub, false);
    assert.equal(x.types.get('com.acme.media.common.PlayerTest').tier, null);
    assert.ok(!x.records.some((r) => r.name === 'PlayerTest' || r.name === 'PackagePrivate'));
  });

  it('with no API marker anywhere, a public type is the heuristic floor and says so', () => {
    const x = extractJavaExports(fakeIndex({
      'src/main/java/com/plain/A.java': cls('com.plain', 'public class A {\n}'),
      'src/main/java/com/plain/B.java': cls('com.plain', 'public class B {\n}'),
    }));
    assert.equal(x.convention.kind, 'none');
    assert.equal(x.types.get('com.plain.A').tier, 'heuristic');
    assert.match(x.records.find((r) => r.name === 'A').idiom, /no API markers/);
  });

  it('one stray marker is not a convention: fewer than the minimum leaves the rest heuristic', () => {
    const x = extractJavaExports(fakeIndex({
      'src/main/java/com/plain/A.java': cls('com.plain', 'public class A {\n}'),
      'src/main/java/com/plain/B.java': cls('com.plain', '@Beta\npublic class B {\n}'),
    }));
    assert.equal(x.convention.kind, 'none');
    assert.equal(x.types.get('com.plain.A').tier, 'heuristic');
    assert.equal(x.types.get('com.plain.B').tier, 'restricted', 'the marked type is still restricted');
  });

  it('where the code names its stable API (@Stable), only those are declared and an unmarked type is not', () => {
    const files = {};
    for (const n of ['A', 'B', 'C']) files[`src/main/java/org/sp/${n}.java`] = cls('org.sp', `@Stable\npublic class ${n} {\n}`);
    files['src/main/java/org/sp/Plain.java'] = cls('org.sp', 'public class Plain {\n}');
    files['src/main/java/org/sp/Ev.java'] = cls('org.sp', '@InterfaceStability.Evolving\npublic class Ev {\n}');
    const x = extractJavaExports(fakeIndex(files));
    assert.equal(x.convention.kind, 'affirming');
    assert.equal(x.types.get('org.sp.A').tier, 'declared');
    assert.match(x.records.find((r) => r.name === 'A').idiom, /@Stable/);
    assert.equal(x.types.get('org.sp.Plain').tier, 'heuristic');
    assert.equal(x.types.get('org.sp.Ev').marker, '@Evolving', 'a qualified annotation is read by its last part');
  });

  it('javadoc @hide above a type restricts it, also when the comment holds lines ending in a brace or semicolon', () => {
    const files = {};
    for (const n of ['H1', 'H2', 'H3']) {
      files[`android/app/${n}.java`] = cls('android.app',
        `/**\n * Not for apps. See {@link Other}\n * <pre>\n *   foo();\n * </pre>\n * {@hide}\n */\npublic class ${n} {\n}`);
    }
    files['android/app/Activity.java'] = cls('android.app', '/** An activity. */\npublic class Activity {\n  /** @hide */\n  public void secret() {}\n}');
    const x = extractJavaExports(fakeIndex(files));
    assert.equal(x.types.get('android.app.H1').marker, 'javadoc @hide');
    assert.equal(x.convention.kind, 'restricting');
    assert.equal(x.types.get('android.app.Activity').tier, 'declared', 'a hidden member does not hide the type');
  });

  it('reads annotation types, enums, records and the Kotlin forms; prose in a header comment is not a declaration', () => {
    const x = extractJavaExports(fakeIndex({
      'a/Retention.java': '/*\n * Licensed to you.\nclass of 2009 notwithstanding\n */\npackage java.lang.annotation;\n\npublic @interface Retention {\n}\n',
      'a/ElementType.java': cls('java.lang.annotation', 'public enum ElementType {\n  TYPE,\n  FIELD,\n  METHOD\n}'),
      'a/Point.java': cls('p.q', 'public record Point(int x, int y) {\n}'),
      'k/Models.kt': 'package p.k\n\ndata class Item(val id: Int)\n\ninternal class Secret\n\nobject Registry {\n  class Entry\n}\n\nsealed interface Shape\n\nenum class Color { RED }\n\ntypealias Ids = List<Int>\n\nfun topLevel(x: Int): Int = x\n\nprivate fun hiddenFun() {}\n\nval String.shout: String get() = uppercase()\n',
    }));
    assert.ok(x.types.has('java.lang.annotation.Retention'), '@interface is a declaration');
    assert.ok(!x.types.has('java.lang.annotation.of'));
    assert.equal(x.types.get('java.lang.annotation.ElementType').kind, 'enum');
    assert.ok(x.types.has('p.q.Point'));
    for (const n of ['Item', 'Registry', 'Shape', 'Color', 'Ids']) assert.equal(x.types.get('p.k.' + n).pub, true, n);
    assert.equal(x.types.get('p.k.Secret').pub, false, 'Kotlin internal is not public');
    assert.ok(x.types.get('p.k.Registry').nested.has('Entry'));
    assert.equal(x.functions.get('p.k.topLevel').pub, true);
    assert.equal(x.functions.get('p.k.hiddenFun').pub, false);
    assert.ok(x.functions.has('p.k.shout'), 'an extension property is named by its own name');
  });
});

describe('Java libraries: a Gradle module, or a package root', () => {
  it('a module is the directory before src/<sourceSet>/ and is named by the packages it declares', () => {
    const x = extractJavaExports(fakeIndex(markedLib()));
    assert.deepEqual([...x.libraries.keys()].sort(), ['com.acme.media.common', 'com.acme.media.demo', 'com.acme.media.ui']);
    assert.equal(x.libraries.get('com.acme.media.common').module, 'lib/common');
    assert.equal(x.fileLibrary.get('demos/main/src/main/java/com/acme/media/demo/MainActivity.java'), 'com.acme.media.demo');
    assert.equal(x.fileLibrary.get('lib/common/src/test/java/com/acme/media/common/PlayerTest.java'), 'com.acme.media.common', 'a test file belongs to its module');
  });

  it('with no such layout, a library is a package root: one segment, or two after com/org/net', () => {
    const x = extractJavaExports(fakeIndex({
      'java/util/List.java': cls('java.util', 'public interface List {\n}'),
      'java/io/File.java': cls('java.io', 'public class File {\n}'),
      'android/net/Uri.java': cls('android.net', 'public class Uri {\n}'),
      'com/android/internal/os/Zygote.java': cls('com.android.internal.os', 'public class Zygote {\n}'),
      'org/apache/http/Header.java': cls('org.apache.http', 'public interface Header {\n}'),
    }));
    assert.deepEqual([...x.libraries.keys()].sort(), ['android', 'com.android', 'java', 'org.apache']);
  });

  it('two modules declaring the same packages are told apart by their directory', () => {
    const x = extractJavaExports(fakeIndex({
      'one/src/main/java/com/dup/a/A.java': cls('com.dup.a', 'public class A {\n}'),
      'two/src/main/java/com/dup/a/B.java': cls('com.dup.a', 'public class B {\n}'),
    }));
    assert.deepEqual([...x.libraries.keys()].sort(), ['com.dup.a [one]', 'com.dup.a [two]']);
  });
});

describe('Java import join, against a live index', () => {
  const B = () => buildJavaJoinContext(fakeIndex(markedLib()));
  const imp = (target, file = 'app/X.java') => ({ target, file, line: 1, module: target.split('.').slice(0, -1).join('.'), name: target.split('.').pop(), star: target.endsWith('.*'), lang: 'java' });

  it('resolved, restricted (naming the marker), private, and not found', () => {
    const ctx = B();
    assert.equal(classifyJavaImport(ctx, imp('com.acme.media.common.Player')).verdict, 'resolved');
    const r = classifyJavaImport(ctx, imp('com.acme.media.common.util.Log'));
    assert.equal(r.verdict, 'restricted'); assert.equal(r.marker, '@UnstableApi');
    assert.equal(classifyJavaImport(ctx, imp('com.acme.media.common.util.PackagePrivate')).verdict, 'private');
    const nf = classifyJavaImport(ctx, imp('com.acme.media.common.Gone'));
    assert.equal(nf.verdict, 'notfound'); assert.equal(nf.reason, 'type');
    assert.equal(classifyJavaImport(ctx, imp('org.elsewhere.Thing')), null, 'a package this index does not declare is not its import');
  });

  it('a nested type and a statically imported member are checked in the type, each with its own not-found', () => {
    const ctx = B();
    const n = classifyJavaImport(ctx, imp('com.acme.media.common.Player.Listener'));
    assert.equal(n.verdict, 'resolved'); assert.equal(n.name, 'Player.Listener');
    assert.equal(classifyJavaImport(ctx, imp('com.acme.media.common.Player.Events')).verdict, 'resolved');
    assert.equal(classifyJavaImport(ctx, imp('com.acme.media.common.Player.Missing')).reason, 'nested');
    const m = classifyJavaImport(ctx, imp('com.acme.media.common.Player.STATE_IDLE'));
    assert.equal(m.verdict, 'resolved'); assert.equal(m.member, 'STATE_IDLE');
    assert.equal(classifyJavaImport(ctx, imp('com.acme.media.common.MediaItem.fromUri')).verdict, 'resolved');
    assert.equal(classifyJavaImport(ctx, imp('com.acme.media.common.MediaItem.EMPTY')).verdict, 'resolved');
    const mm = classifyJavaImport(ctx, imp('com.acme.media.common.MediaItem.NOPE'));
    assert.equal(mm.verdict, 'notfound'); assert.equal(mm.reason, 'member');
  });

  it('an all-capitals nested class and an enum constant are found (the two misreadings of the first count)', () => {
    const ctx = buildJavaJoinContext(fakeIndex({
      'android/os/Build.java': cls('android.os', 'public class Build {\n  public static class VERSION {\n    public static final int SDK_INT = 3;\n  }\n}'),
      'java/util/concurrent/TimeUnit.java': cls('java.util.concurrent', 'public enum TimeUnit {\n  NANOSECONDS,\n  MILLISECONDS,\n  SECONDS;\n}'),
    }));
    const v = classifyJavaImport(ctx, imp('android.os.Build.VERSION'));
    assert.equal(v.verdict, 'resolved'); assert.equal(v.name, 'Build.VERSION');
    assert.equal(classifyJavaImport(ctx, imp('android.os.Build.VERSION.SDK_INT')).verdict, 'resolved');
    assert.equal(classifyJavaImport(ctx, imp('java.util.concurrent.TimeUnit.MILLISECONDS')).verdict, 'resolved');
    assert.equal(classifyJavaImport(ctx, imp('java.util.concurrent.TimeUnit.FORTNIGHTS')).reason, 'member');
  });

  it('a star import of a package is counted and not judged; a star import of a type is judged as the type', () => {
    const ctx = B();
    assert.equal(classifyJavaImport(ctx, imp('com.acme.media.common.*')).verdict, 'star');
    assert.equal(classifyJavaImport(ctx, imp('com.acme.media.common.util.Log.*')).verdict, 'restricted');
  });

  // Both found by reading the real join of ExoPlayer against the Android 1.5 framework source.
  it('a package named "spec" is not test code; a "tests" directory is', () => {
    const ctx = buildJavaJoinContext(fakeIndex({
      'javax/crypto/spec/IvParameterSpec.java': cls('javax.crypto.spec', 'public class IvParameterSpec {\n}'),
      'junit/framework/TestCase.java': cls('junit.framework', 'public abstract class TestCase {\n}'),
      'tests/CoreTests/android/core/HeapTest.java': cls('android.core', 'public class HeapTest {\n}'),
    }));
    assert.equal(classifyJavaImport(ctx, imp('javax.crypto.spec.IvParameterSpec')).verdict, 'resolved');
    assert.equal(classifyJavaImport(ctx, imp('junit.framework.TestCase')).verdict, 'resolved');
    const t = classifyJavaImport(ctx, imp('android.core.HeapTest'));
    assert.equal(t.verdict, 'private'); assert.equal(t.reason, 'test source set');
  });

  it('an import from a subpackage the provider does not declare says so, and does not take the subpackage for a type', () => {
    const ctx = buildJavaJoinContext(fakeIndex({ 'android/media/AudioTrack.java': cls('android.media', 'public class AudioTrack {\n}') }));
    const v = classifyJavaImport(ctx, imp('android.media.metrics.LogSessionId'));
    assert.equal(v.verdict, 'notfound'); assert.equal(v.reason, 'package');
    assert.equal(v.subpackage, 'android.media.metrics'); assert.equal(v.name, 'LogSessionId');
    const c = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(c, buildCatalogEntry(ctx.B, { indexName: '.fw' }));
    const cv = classifyJavaAgainstCatalog(c, javaCatalogIndex(c), imp('android.media.metrics.LogSessionId'));
    assert.equal(cv.reason, 'package'); assert.equal(cv.subpackage, 'android.media.metrics');
  });

  // Three more from reading the join of ExoPlayer against itself, where every name exists.
  it('a declaration behind a leading comment is read: /* package */ final class X', () => {
    const ctx = buildJavaJoinContext(fakeIndex({
      'm/src/main/java/p/q/Utils.java': cls('p.q', '/** Helpers. */\n/* package */ final class Utils {\n  public static long toUs(long x) { return x; }\n}'),
      'm/src/main/java/p/q/Open.java': cls('p.q', '/* a note */ public class Open {\n}'),
    }));
    const v = classifyJavaImport(ctx, imp('p.q.Utils.toUs'));
    assert.equal(v.verdict, 'private'); assert.equal(v.reason, 'not public');
    assert.equal(classifyJavaImport(ctx, imp('p.q.Open')).verdict, 'resolved');
  });

  it('a constant of mixed case is a member, not a nested type', () => {
    const ctx = buildJavaJoinContext(fakeIndex({
      'p/C.java': cls('p', 'public final class C {\n  public static final int CENC_TYPE_cenc = 1;\n  @SuppressWarnings("x")\n  public static final String ARGUMENT_ON =\n      "on";\n  /* package */ static final String ARGUMENT_HELD =\n      "held";\n  public static final class Inner {\n  }\n}'),
    }));
    const v = classifyJavaImport(ctx, imp('p.C.CENC_TYPE_cenc'));
    assert.equal(v.verdict, 'resolved'); assert.equal(v.member, 'CENC_TYPE_cenc');
    assert.equal(classifyJavaImport(ctx, imp('p.C.ARGUMENT_HELD')).verdict, 'resolved', 'a member behind an inline comment');
    assert.equal(classifyJavaImport(ctx, imp('p.C.ARGUMENT_ON')).verdict, 'resolved');
    assert.equal(classifyJavaImport(ctx, imp('p.C.Inner')).verdict, 'resolved');
    assert.equal(classifyJavaImport(ctx, imp('p.C.Absent')).reason, 'nested');
  });

  it('a package-info.java belongs to its module, and declares nothing', () => {
    const x = extractJavaExports(fakeIndex({
      'm/src/main/java/p/q/package-info.java': '@NonNullApi\npackage p.q;\n\nimport p.util.NonNullApi;\n',
      'm/src/main/java/p/q/A.java': cls('p.q', 'public class A {\n}'),
    }));
    assert.equal(x.fileLibrary.get('m/src/main/java/p/q/package-info.java'), 'p.q');
    assert.equal(x.types.size, 1);
  });

  it('a Kotlin top-level function is found by its name in the package', () => {
    const ctx = buildJavaJoinContext(fakeIndex({ 'k/U.kt': 'package p.k\n\nfun launchIt() {}\n' }));
    const v = classifyJavaImport(ctx, imp('p.k.launchIt'));
    assert.equal(v.verdict, 'resolved'); assert.equal(v.kind, 'function');
    assert.equal(classifyJavaImport(ctx, imp('p.k.absent')).verdict, 'notfound');
  });
});

describe('Java in a catalog', () => {
  const lib = () => fakeIndex(markedLib(), '.acme');
  const app = () => fakeIndex({
    'src/main/java/com/shop/Main.java': cls('com.shop',
      'import com.acme.media.common.Player;\nimport com.acme.media.common.Player.Listener;\nimport com.acme.media.common.util.Log;\nimport com.acme.media.common.Vanished;\nimport java.util.List;\n\npublic class Main {\n}'),
  }, '.shop');

  it('buildCatalogEntry adds one library per module, keyed java:<name>, holding declared and restricted types', () => {
    const libs = buildCatalogEntry(lib(), { indexName: '.acme' });
    assert.deepEqual(Object.keys(libs).sort(), ['java:com.acme.media.common', 'java:com.acme.media.demo', 'java:com.acme.media.ui']);
    const e = libs['java:com.acme.media.common'];
    assert.equal(e.language, 'java'); assert.equal(e.name, 'com.acme.media.common'); assert.equal(e.index, '.acme');
    assert.equal(e.packages['com.acme.media.common'].Player.tier, 'declared');
    assert.deepEqual(e.packages['com.acme.media.common'].Player.nested, ['Events', 'Listener']);
    assert.equal(e.packages['com.acme.media.common.util'].Log.tier, 'restricted');
    assert.equal(e.packages['com.acme.media.common.util'].Log.marker, '@UnstableApi');
    assert.ok(!e.packages['com.acme.media.common.util'].PackagePrivate, 'a non-public type is not baked');
    assert.equal(e.exportCount, 2, 'restricted types are in the entry and are not counted as exports');
    assert.ok(exportNames(e).has('com.acme.media.common.Player'), 'a Java name is the qualified name');
  });

  it('an import is judged against the catalog: resolved, restricted, not found; a nested type from the baked list', () => {
    const c = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(c, buildCatalogEntry(lib(), { indexName: '.acme' }));
    const px = javaCatalogIndex(c);
    const rows = extractImports(app()).rows;
    const got = Object.fromEntries(rows.map((r) => [r.target, classifyJavaAgainstCatalog(c, px, r)]));
    assert.equal(got['com.acme.media.common.Player'].verdict, 'resolved');
    assert.equal(got['com.acme.media.common.Player'].library, 'java:com.acme.media.common');
    assert.equal(got['com.acme.media.common.Player.Listener'].verdict, 'resolved');
    assert.equal(got['com.acme.media.common.util.Log'].verdict, 'restricted');
    assert.equal(got['com.acme.media.common.util.Log'].marker, '@UnstableApi');
    assert.equal(got['com.acme.media.common.Vanished'].verdict, 'notfound');
    assert.equal(got['java.util.List'], null, 'nothing in the catalog declares java.util');
  });

  it('who-uses: another index is credited by its name; a restricted type is credited too; names are qualified', () => {
    const c = { version: CATALOG_VERSION, libraries: {} };
    mergeCatalog(c, buildCatalogEntry(lib(), { indexName: '.acme' }));
    const a = app();
    annotateUsedBy(c, '.shop', extractImports(a).rows, { index: a });
    const u = c.libraries['java:com.acme.media.common'].usedBy;
    assert.deepEqual(u['com.acme.media.common.Player'], { '.shop': 2 }, 'the type and its nested type both credit the type');
    assert.deepEqual(u['com.acme.media.common.util.Log'], { '.shop': 1 });
    assert.equal(u['com.acme.media.common.Vanished'], undefined);
  });

  it('who-uses inside one index: another module is credited as "<index> :: <library>", a module is not its own user', () => {
    const c = { version: CATALOG_VERSION, libraries: {} };
    const l = lib();
    mergeCatalog(c, buildCatalogEntry(l, { indexName: '.acme' }));
    annotateUsedBy(c, '.acme', extractImports(l).rows, { index: l });
    const u = c.libraries['java:com.acme.media.common'].usedBy;
    assert.deepEqual(u['com.acme.media.common.Player'], { '.acme :: com.acme.media.demo': 1, '.acme :: com.acme.media.ui': 2 });
    assert.deepEqual(u['com.acme.media.common.util.Log'], { '.acme :: com.acme.media.ui': 1 }, 'the module\'s own test importing Log is not use by another');
    assert.deepEqual(c.libraries['java:com.acme.media.ui'].usedBy, { 'com.acme.media.ui.PlayerView': { '.acme :: com.acme.media.demo': 1 } });
    assert.equal(creditIndex('.acme :: com.acme.media.ui'), '.acme');
    assert.deepEqual(whoUsesSnapshot(c)['java:com.acme.media.common'], ['.acme']);
    assert.deepEqual(carriedUsers(c, new Set()).map((x) => x.index), ['.acme']);
    assert.ok(forgetUser(c, '.acme') >= 4);
    assert.equal(c.libraries['java:com.acme.media.common'].usedBy, undefined);
  });

  it('a library entry emitted again keeps its credits, the in-index ones included', () => {
    const c = { version: CATALOG_VERSION, libraries: {} };
    const l = lib();
    mergeCatalog(c, buildCatalogEntry(l, { indexName: '.acme' }));
    annotateUsedBy(c, '.acme', extractImports(l).rows, { index: l });
    annotateUsedBy(c, '.shop', extractImports(app()).rows, { index: app() });
    mergeCatalog(c, buildCatalogEntry(l, { indexName: '.acme' }));
    const u = c.libraries['java:com.acme.media.common'].usedBy['com.acme.media.common.Player'];
    assert.deepEqual(u, { '.acme :: com.acme.media.demo': 1, '.acme :: com.acme.media.ui': 2, '.shop': 2 });
  });

  it('a Python library and a Java library of the same name do not meet: the Java key carries its language', () => {
    const c = { version: CATALOG_VERSION, libraries: {
      java: { index: '.pyjava', insidePackage: true, packages: { util: { List: { tier: 'declared', defSite: 'util.py:1' } } } },
    } };
    mergeCatalog(c, buildCatalogEntry(fakeIndex({ 'java/util/List.java': cls('java.util', 'public interface List {\n}') }, '.jdk'), { indexName: '.jdk' }));
    assert.deepEqual(Object.keys(c.libraries).sort(), ['java', 'java:java']);
    const a = fakeIndex({ 'A.java': cls('x', 'import java.util.List;\n\nclass A {\n}') }, '.a');
    annotateUsedByJava(c, '.a', extractImports(a).rows, extractJavaExports(a).fileLibrary);
    assert.deepEqual(c.libraries['java:java'].usedBy, { 'java.util.List': { '.a': 1 } });
  });
});

describe('Java exports, end to end on the command line', () => {
  it('--exports, --emit-catalog, --imports, --used-by and --imports-from on three small indexes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-java-exports-'));
    const w = (rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
    const ce = (...a) => spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), ...a], { cwd: dir, encoding: 'utf8', timeout: 120000 });
    const ok = (r) => { assert.equal(r.status, 0, (r.stderr || '').slice(0, 600)); return r; };
    try {
      for (const [fp, text] of Object.entries(markedLib())) w('acme/' + fp, text);
      w('shop/src/main/java/com/shop/Main.java', cls('com.shop',
        'import com.acme.media.common.Player;\nimport com.acme.media.common.util.Log;\nimport com.acme.media.common.Vanished;\n\npublic class Main {\n  void f() { }\n}'));
      w('kiosk/src/main/java/com/kiosk/Kiosk.java', cls('com.kiosk',
        'import com.acme.media.common.Player;\nimport com.acme.media.common.MediaItem;\n\npublic class Kiosk {\n  void g() { }\n}'));
      w('web/app.js', 'import fs from "fs";\nexport function go() { return fs; }\n');
      for (const n of ['acme', 'shop', 'kiosk', 'web']) ok(ce('--build-index', n, '--index-path', '.' + n));

      // --exports: summary by library and package, tiers from the markers.
      const ex = ok(ce('--index-path', '.acme', '--exports')).stdout;
      assert.match(ex, /Java\/Kotlin/);
      assert.match(ex, /@UnstableApi/, 'the markers found are named');
      assert.match(ex, /com\.acme\.media\.common\b.*A:2/);
      assert.match(ex, /com\.acme\.media\.common\.util\b.*R:4/);
      // --exports <package>: the names, a restricted one with its marker.
      const exu = ok(ce('--index-path', '.acme', '--exports', 'com.acme.media.common.util')).stdout;
      assert.match(exu, /R\s+Log\s.*Log\.java:\d+.*@UnstableApi/);
      assert.doesNotMatch(exu, /PackagePrivate/);
      assert.doesNotMatch(exu, /MediaItem/, 'the package scope is exact about segments');

      // An index with neither language says which languages are read, and what it holds.
      const none = ok(ce('--index-path', '.web', '--exports')).stdout;
      assert.match(none, /Python/); assert.match(none, /Java/);
      assert.doesNotMatch(none, /#153 follow-ups/);

      // One catalog from all three.
      w('all.txt', '.acme\n.shop\n.kiosk\n');
      ok(ce('--multi-index', '@all.txt', '--exports', '--emit-catalog', 'cat.json'));
      const cat = JSON.parse(fs.readFileSync(path.join(dir, 'cat.json'), 'utf8'));
      const common = cat.libraries['java:com.acme.media.common'];
      assert.equal(common.language, 'java');
      assert.deepEqual(common.usedBy['com.acme.media.common.Player'],
        { '.acme :: com.acme.media.demo': 1, '.acme :: com.acme.media.ui': 2, '.kiosk': 1, '.shop': 1 });
      assert.deepEqual(common.usedBy['com.acme.media.common.util.Log'], { '.acme :: com.acme.media.ui': 1, '.shop': 1 });

      // --imports: each import of the app judged against the catalog.
      const im = ok(ce('--index-path', '.shop', '--imports', 'cat.json')).stdout;
      assert.match(im, /com\.acme\.media\.common \[Java\]/);
      assert.match(im, /Player\s.*tier A/);
      assert.match(im, /R\s+Log\s.*restricted: @UnstableApi/);
      assert.match(im, /\?\s+Vanished\s/);
      assert.match(im, /1 restricted/);

      // --used-by: who imports each type, restricted ones included.
      const ub = ok(ce('--index-path', '.acme', '--exports', 'com.acme.media.common', '--used-by', 'cat.json')).stdout;
      assert.match(ub, /Player[\s\S]*used by .*\.kiosk\(1\)/);
      // The index's use of its own types is left out since 2026-12-31, and --show-own-use counts it.
      assert.doesNotMatch(ub, /\.acme :: com\.acme\.media\.ui/);
      const own = ok(ce('--index-path', '.acme', '--exports', 'com.acme.media.common', '--used-by', 'cat.json', '--show-own-use')).stdout;
      assert.match(own, /\.acme :: com\.acme\.media\.ui\(2\)/);
      assert.match(own, /Player[\s\S]*used by .*\.kiosk\(1\)/);

      // --imports-from: the live join, which also checks members.
      const jf = ok(ce('--index-path', '.shop', '--imports-from', '.acme')).stdout;
      assert.match(jf, /1 resolved, 1 restricted, 0 private-or-internal, 1 not-found-in-B/);
      assert.match(jf, /R\s+Log\s.*@UnstableApi/);
      // A library joined to itself: module against module, its own imports left out.
      const self = ok(ce('--index-path', '.acme', '--imports-from', '.acme')).stdout;
      assert.match(self, /com\.acme\.media\.demo\s+3 resolved\s+1 restricted/, 'MediaItem, Player and PlayerView; GlUtil is restricted');
      assert.match(self, /sites of a library importing its own types left out/);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});

describe('Java exports in the GUI route', () => {
  it('/api/exports lists a Java index by package, with the restricted count and each marker', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-java-exports-route-'));
    let server = null; let log = '';
    try {
      for (const [fp, text] of Object.entries(markedLib())) {
        const p = path.join(dir, 'acme', fp); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text);
      }
      const built = spawnSync(process.execPath, [path.join(CE_ROOT, 'src', 'index.js'), '--build-index', 'acme', '--index-path', '.acme'], { cwd: dir, encoding: 'utf8', timeout: 120000 });
      assert.equal(built.status, 0, (built.stderr || '').slice(0, 600));
      const port = await new Promise((resolve, reject) => {
        const s = net.createServer();
        s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
        s.on('error', reject);
      });
      server = spawn(process.execPath, ['src/server.js', '--port', String(port), '--index-path', path.join(dir, '.acme')], { cwd: CE_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
      server.stdout.on('data', (d) => { log += d; }); server.stderr.on('data', (d) => { log += d; });
      const deadline = Date.now() + 60000; let up = false;
      while (!up && Date.now() < deadline) {
        try { up = (await fetch(`http://127.0.0.1:${port}/api/indexes`)).ok; } catch { /* not up yet */ }
        if (!up) await new Promise((r) => setTimeout(r, 250));
      }
      assert.ok(up, `server did not answer on ${port}:\n${log.slice(0, 1500)}`);
      const r = await fetch(`http://127.0.0.1:${port}/api/exports?index=.acme`);
      assert.equal(r.status, 200, `status ${r.status}\n${log.slice(0, 800)}`);
      const body = await r.json();
      assert.ok(body.total >= 2, `packages listed: ${JSON.stringify(body).slice(0, 300)}`);
      const util = body.exports.find((p) => p.package === 'com.acme.media.common.util');
      assert.ok(util, `packages: ${body.exports.map((p) => p.package).join(', ')}`);
      assert.equal(util.r, 4, 'the restricted count');
      assert.equal(util.a, 0);
      const logRow = util.sites.find((s) => s.name === 'Log');
      assert.equal(logRow.tiers, 'R'); assert.equal(logRow.dottedPath, '[@UnstableApi]');
      assert.match(logRow.filepath, /Log\.java$/);
      const common = body.exports.find((p) => p.package === 'com.acme.media.common');
      assert.equal(common.a, 2);
      assert.ok(!common.sites.some((s) => s.name === 'PackagePrivate'), 'a type that is not public is not listed');
    } finally {
      if (server) server.kill();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
    }
  });
});
