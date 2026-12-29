package app.lumo.tv;

import androidx.media3.common.ParserException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.Extractor;
import androidx.media3.extractor.ExtractorsFactory;
import androidx.media3.extractor.mkv.MatroskaExtractor;
import androidx.media3.extractor.text.DefaultSubtitleParserFactory;

import android.net.Uri;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** An MKV index also lists subtitle lines, and only video entries are keyframes. Media3 seeks by the
 * video entries alone, so a film indexed only by another track could not be sought at all.
 * Its own chapter reader fails on nested chapters, so it never sees them. */
@UnstableApi
final class VideoCueExtractor extends MatroskaExtractor {
    private static final int TRACK_ENTRY = 0xAE, TRACK_NUMBER = 0xD7, TRACK_TYPE = 0x83, CODEC_ID = 0x86;
    private static final int CUES = 0x1C53BB6B, CUE_POINT = 0xBB, CUE_TIME = 0xB3;
    private static final int CUE_TRACK_POSITIONS = 0xB7, CUE_TRACK = 0xF7, CUE_CLUSTER_POSITION = 0xF1;
    private static final int VIDEO = 1;
    private static final int CHAPTERS = 0x1043A770, EDITION = 0x45B9, CHAPTER = 0xB6, CHAPTER_START = 0x91;
    private static final int CHAPTER_DISPLAY = 0x80, CHAPTER_NAME = 0x85, CHAPTER_LANGUAGE = 0x437C, CHAPTER_HIDDEN = 0x98;
    private static final int CHAPTER_UID = 0x73C4, CHAPTER_END = 0x92, CHAPTER_TRACK = 0x8F, CHAPTER_TRACK_UID = 0x89;
    private static final int SKIP = 0; // EbmlProcessor.ELEMENT_TYPE_UNKNOWN
    private final Set<Long> video = new HashSet<>();
    private final List<long[]> cues = new ArrayList<>();
    private final Chapters chapters;
    private final List<Chapters.Chapter> edition = new ArrayList<>();
    private Chapters.Chapter chapter;
    private String name, language;
    private int depth;
    private boolean chaptersRead;
    private long number, type, time, track, position;

    VideoCueExtractor(Chapters chapters) {
        super(new DefaultSubtitleParserFactory());
        this.chapters = chapters;
    }

    static ExtractorsFactory factory(Chapters chapters) {
        DefaultExtractorsFactory standard = new DefaultExtractorsFactory();
        return new ExtractorsFactory() {
            @Override public Extractor[] createExtractors() { return replace(standard.createExtractors(), chapters); }
            @Override public Extractor[] createExtractors(Uri uri, Map<String, List<String>> headers) {
                return replace(standard.createExtractors(uri, headers), chapters);
            }
        };
    }

    private static Extractor[] replace(Extractor[] extractors, Chapters chapters) {
        for (int i = 0; i < extractors.length; i++)
            if (extractors[i] instanceof MatroskaExtractor) extractors[i] = new VideoCueExtractor(chapters);
        return extractors;
    }

    @Override protected int getElementType(int id) {
        switch (id) {
            case CHAPTERS: case EDITION: case CHAPTER: case CHAPTER_DISPLAY: return super.getElementType(CUES);
            case CUE_TRACK: case CHAPTER_START: case CHAPTER_HIDDEN: return super.getElementType(CUE_TIME);
            case CHAPTER_NAME: case CHAPTER_LANGUAGE: return super.getElementType(CODEC_ID);
            case CHAPTER_UID: case CHAPTER_END: case CHAPTER_TRACK: case CHAPTER_TRACK_UID: return SKIP;
            default: return super.getElementType(id);
        }
    }

    @Override protected void startMasterElement(int id, long contentPosition, long contentSize) throws ParserException {
        if (id == CUES) cues.clear();
        if (id == CUE_TRACK_POSITIONS) track = position = -1;
        if (id == EDITION) {
            edition.clear();
            depth = 0; // a lost connection may have ended the last reading inside a chapter
        }
        // Only the top level: nested chapters are parts of a scene.
        if (id == CHAPTER && ++depth == 1) edition.add(chapter = new Chapters.Chapter());
        if (id == CHAPTER_DISPLAY) {
            name = "";
            language = "eng"; // the default of the format
        }
        if (!ofChapters(id)) super.startMasterElement(id, contentPosition, contentSize);
    }

    @Override protected void integerElement(int id, long value) throws ParserException {
        // Cues are passed on together at the end of the index.
        if (id == CUE_TIME) time = value;
        else if (id == CUE_TRACK) track = value;
        else if (id == CUE_CLUSTER_POSITION) position = value;
        else if (id == CHAPTER_START) {
            if (depth == 1) chapter.start = value / 1_000_000;
        } else if (id == CHAPTER_HIDDEN) {
            if (depth == 1) chapter.hidden = value == 1;
        }
        else {
            if (id == TRACK_NUMBER) number = value;
            if (id == TRACK_TYPE) type = value;
            super.integerElement(id, value);
        }
    }

    @Override protected void stringElement(int id, String value) throws ParserException {
        if (id == CHAPTER_NAME) name = value;
        else if (id == CHAPTER_LANGUAGE) language = value;
        else super.stringElement(id, value);
    }

    @Override protected void endMasterElement(int id) throws ParserException {
        if (id == TRACK_ENTRY && type == VIDEO) video.add(number);
        if (id == CUE_TRACK_POSITIONS && position >= 0) cues.add(new long[]{time, track, position});
        if (id == CHAPTER_DISPLAY && depth == 1) chapter.name(name, language.equals(chapters.language));
        if (id == CHAPTER) depth--;
        // Other editions are other cuts of the same film.
        if (id == EDITION && !chaptersRead && !edition.isEmpty()) {
            chaptersRead = true;
            chapters.set(edition);
        }
        if (id == CUES) {
            for (long[] cue : keyframes(cues, video)) {
                super.startMasterElement(CUE_POINT, 0, 0);
                super.integerElement(CUE_TIME, cue[0]);
                // Media3 looks only at the entries of its main video track.
                for (long target : video.isEmpty() ? Collections.singleton(cue[1]) : video) {
                    super.startMasterElement(CUE_TRACK_POSITIONS, 0, 0);
                    super.integerElement(CUE_TRACK, target);
                    super.integerElement(CUE_CLUSTER_POSITION, cue[2]);
                    super.endMasterElement(CUE_TRACK_POSITIONS);
                }
            }
            cues.clear();
        }
        if (!ofChapters(id)) super.endMasterElement(id);
    }

    private static boolean ofChapters(int id) {
        return id == EDITION || id == CHAPTER || id == CHAPTER_DISPLAY;
    }

    /** Entries {time, track, position} of the video. All of them if the video has none. */
    static List<long[]> keyframes(List<long[]> cues, Set<Long> video) {
        List<long[]> found = new ArrayList<>();
        for (long[] cue : cues) if (video.contains(cue[1])) found.add(cue);
        return found.isEmpty() ? cues : found;
    }
}
