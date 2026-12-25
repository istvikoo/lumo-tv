#import <Cocoa/Cocoa.h>
#import <MediaPlayer/MediaPlayer.h>
#import <OpenGL/gl3.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>
#include <mpv/client.h>
#include <mpv/render_gl.h>

#include <node_api.h>

// One native overlay inside Electron's existing NSView. All AppKit calls run on the main thread.
static NSView *overlay;
static NSView *video;
static NSOpenGLContext *glContext;
static NSOpenGLPixelFormat *glFormat;
static __weak NSResponder *previous;
static BOOL landed;             // the seek has shown its frame, the data may still be short
static BOOL stopped, presented, restarted, revealed;
static BOOL finished;           // the chosen episode comes after the end of this one
static BOOL windowedBefore;     // fullscreen was entered in the player, episodes ago
static NSProgressIndicator *spinner;
static NSView *waitView;        // the spinner and what it waits for, above the controls
static NSTextField *waitLabel, *torrentLabel;
static double torrentSpeed = -1, torrentPeers = -1; // -1 = TorrServer has not answered
static BOOL holding;            // paused by us until there is enough to go on

// While the web loading screen is visible, let its Back button receive clicks.
@interface LumoSurface : NSView
@end
@implementation LumoSurface
- (NSView *)hitTest:(NSPoint)point { return revealed ? [super hitTest:point] : nil; }
@end
// Never takes a click.
@interface LumoPill : NSView
@end
@implementation LumoPill
- (NSView *)hitTest:(NSPoint)point { return nil; }
@end
static mpv_handle *player;
static mpv_render_context *renderer;
static NSWindow *window;
static id movementMonitor;
static BOOL acceptedMoves;

static void *lookup(void *ctx, const char *name) { return dlsym(RTLD_DEFAULT, name); }
static void redraw(void *ctx) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (renderer) [video.layer setNeedsDisplay];
    });
}

static NSString *timestamp(int seconds) {
    return [NSString stringWithFormat:@"%d:%02d:%02d", seconds/3600, seconds/60%60, seconds%60];
}

static void stopWaiting(void);
static void hold(void);
static void endNowPlaying(void);
#include "Controls.h"

@interface LumoVideo : NSView
@property double swipe, lastKey;
@property BOOL pressing; // a click on the picture that may become a force click
@property NSInteger axis, repeats;
@property unsigned short lastCode, seekKey;
@end

// Keep color management on the movie layer. AppKit controls remain in SDR.
@interface LumoPicture : CAOpenGLLayer
@property NSInteger redBits;
@property BOOL dirtyColor, forceSDR;
- (void)updateColor;
@property NSString *source, *output;
@property (weak) NSScreen *screen;
@property double headroom, nextPeakUpdate, rampUntil;
@property NSInteger peak;
@end

@implementation LumoPicture

// Convert both HDR transfer functions to a known PQ output. Never tag SDR pixels as PQ.
- (void)updateColor {
    NSScreen *screen = window.screen;
    if (!screen) return;
    double headroom = screen.maximumExtendedDynamicRangeColorComponentValue;
    BOOL changed = _screen != screen;
    if (!_dirtyColor && !changed && uptime() < _nextPeakUpdate) return;
    if (!_dirtyColor && !changed && fabs(_headroom - headroom) < 0.02 &&
        (!_peak || fabs(_peak - 100 * headroom) < 6)) return;
    _screen = screen;
    _dirtyColor = NO;
    _headroom = headroom;
    if (changed) self.contentsScale = window.backingScaleFactor;
    NSString *gamma = mpvText(@"video-params/gamma");
    NSString *prim = mpvText(@"video-params/primaries");
    if (!gamma.length) return;
    BOOL pq = [gamma isEqual:@"pq"];
    BOOL hlg = [gamma isEqual:@"hlg"];
    BOOL hdr = pq || hlg;
    _source = pq ? @"HDR · PQ" : hlg ? @"HDR · HLG" : @"SDR";
    controls.stats.source = [NSString stringWithFormat:@"%@ · %@", _source, prim.uppercaseString];

    // Request EDR before testing current headroom. It ramps up after the layer becomes visible.
    double potential = screen.maximumPotentialExtendedDynamicRangeColorComponentValue;
    BOOL request = hdr && !_forceSDR && _redBits >= 10 && potential > 1;
    BOOL activating = request && (!self.wantsExtendedDynamicRangeContent || changed);
    if (self.wantsExtendedDynamicRangeContent != request)
        self.wantsExtendedDynamicRangeContent = request;
    if (activating) _rampUntil = uptime() + 3;
    _nextPeakUpdate = uptime() + 1;
    // Use 100 nits as reference white and round to avoid recompiling shaders for tiny changes.
    double available = uptime() < _rampUntil ? potential : headroom;
    NSInteger peak = request && available > 1.01 ? MAX(101, lround(available * 10) * 10) : 0;
    BOOL extended = peak > 0;
    if (!_output || peak != _peak || changed || hdr != (controls.range != nil)) {
        CGColorSpaceRef space = extended ? CGColorSpaceCreateWithName(kCGColorSpaceITUR_2100_PQ) : NULL;
        NSString *target = @(peak).stringValue;
        if (!space || mpv_set_property_string(player, "target-prim", "bt.2020") < 0 ||
            mpv_set_property_string(player, "target-trc", "pq") < 0 ||
            mpv_set_property_string(player, "target-peak", target.UTF8String) < 0) {
            extended = NO;
            peak = 0;
            if (space) CGColorSpaceRelease(space);
            space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
            mpv_set_property_string(player, "target-prim", "bt.709");
            mpv_set_property_string(player, "target-trc", "srgb");
            mpv_set_property_string(player, "target-peak", "auto");
        }
        mpv_set_property_string(player, "tone-mapping", hdr ? "bt.2390" : "auto");
        self.colorspace = space;
        if (space) CGColorSpaceRelease(space);
        _peak = peak;
    }
    _output = extended ? [NSString stringWithFormat:@"PQ · EDR %.2f×", headroom] :
        hdr ? @"SDR · BT.2390" : @"SDR";
    controls.stats.output = _output;
    controls.range = hdr ? [NSString stringWithFormat:@"%@ → %@",pq ? @"PQ" : @"HLG", extended ? @"EDR" : @"SDR"] : nil;
    [controls setNeedsDisplay:YES];
    [self setNeedsDisplay];
}
- (CGLPixelFormatObj)copyCGLPixelFormatForDisplayMask:(uint32_t)mask {
    return CGLRetainPixelFormat(glFormat.CGLPixelFormatObj);
}
- (CGLContextObj)copyCGLContextForPixelFormat:(CGLPixelFormatObj)format {
    return CGLRetainContext(glContext.CGLContextObj);
}
- (void)drawInCGLContext:(CGLContextObj)ctx pixelFormat:(CGLPixelFormatObj)pf
           forLayerTime:(CFTimeInterval)time displayTime:(const CVTimeStamp *)ts {
    if (!renderer || ctx != glContext.CGLContextObj || self != video.layer) return;
    CGLSetCurrentContext(ctx);
    GLint viewport[4], fbo;
    glGetIntegerv(GL_VIEWPORT, viewport);
    glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &fbo);
    if (!viewport[2] || !viewport[3]) return;
    GLint bits = 0;
    glGetFramebufferAttachmentParameteriv(GL_DRAW_FRAMEBUFFER, fbo ? GL_COLOR_ATTACHMENT0 : GL_BACK_LEFT,
                                          GL_FRAMEBUFFER_ATTACHMENT_RED_SIZE, &bits);
    if (_redBits != bits) { _redBits = bits; _dirtyColor = YES; }
    mpv_opengl_fbo target = {fbo, viewport[2], viewport[3], 0};
    int flip = 1;
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_OPENGL_FBO, &target}, {MPV_RENDER_PARAM_FLIP_Y, &flip}, {0}
    };
    mpv_render_frame_info info = {0};
    mpv_render_context_get_info(renderer, (mpv_render_param){MPV_RENDER_PARAM_NEXT_FRAME_INFO, &info});
    mpv_render_context_render(renderer, params);
    [super drawInCGLContext:ctx pixelFormat:pf forLayerTime:time displayTime:ts];
    if (!presented && (info.flags & MPV_RENDER_FRAME_INFO_PRESENT)) {
        presented = YES;
    }
}
@end

@implementation LumoVideo
- (BOOL)acceptsFirstResponder { return YES; }
- (CALayer *)makeBackingLayer { return [LumoPicture layer]; }
- (void)toggleHDR {
    if (!controls.range) return;
    LumoPicture *picture = (LumoPicture *)self.layer;
    picture.forceSDR = !picture.forceSDR;
    picture.dirtyColor = YES;
    [picture updateColor];
    controls.nextBadges = 0;
    [controls feedback:picture.forceSDR ? @"SDR" : (controls.config[@"autoMode"] ?: @"Auto")];
}
- (void)click {
    if (self != video) return;
    // Still held: it may yet become a force click.
    if (_pressing && (NSEvent.pressedMouseButtons & 1)) return [self performSelector:@selector(click) withObject:nil afterDelay:0.05];
    [controls toggle:nil];
}
- (void)mouseDown:(NSEvent *)event {
    NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
    if (controls.range && !controls.hiddenControls && NSPointInRect(point, controls.rangeRect)) {
        [self toggleHDR];
        return;
    }
    // Not between the buttons at the bottom.
    _pressing = controls.hiddenControls || point.y > 110;
    [controls wake];
    [NSObject cancelPreviousPerformRequestsWithTarget:self];
    if (event.clickCount == 2) [controls full:nil];
    else if (event.clickCount == 1) [self performSelector:@selector(click) withObject:nil afterDelay:NSEvent.doubleClickInterval];
}
// Force click: fullscreen and back. Once per press, and without the pause of a plain click.
- (void)pressureChangeWithEvent:(NSEvent *)event {
    if (event.stage < 2 || !_pressing) return;
    _pressing = NO;
    [NSObject cancelPreviousPerformRequestsWithTarget:self];
    [controls full:nil];
}
- (void)keyUp:(NSEvent *)event {
    if (_seekKey && event.keyCode == _seekKey) {
        _seekKey = 0;
        controls.previewingKey = NO;
        [controls seekTo:controls.keyTarget];
    } else [super keyUp:event];
}
- (void)keyDown:(NSEvent *)event {
    if (event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption))
        return [super keyDown:event];
    if (event.isARepeat && (event.keyCode < 123 || event.keyCode > 126)) return;
    if (event.isARepeat && event.keyCode == _lastCode) {
        if (event.timestamp - _lastKey < 0.18) return;
        _repeats++;
    } else _repeats = 0;
    _lastCode = event.keyCode;
    _lastKey = event.timestamp;
    double step = (event.modifierFlags & NSEventModifierFlagShift) || _repeats >= 8 ? 60 : _repeats >= 4 ? 30 : 10;
    switch (event.keyCode) {
        case 4: [self toggleHDR]; break;
        case 34: [controls info:nil]; break;
        case 14: [controls showEpisodes:nil]; break;
        case 45: [controls next:nil]; break;
        case 35: [controls previous:nil]; break;
        case 8: [controls showChapters:nil]; break;
        case 36:
        case 76:
            if (card) [card watch:nil];
            else if (skipButton) [controls skipIntro:nil];
            break;
        case 0: [controls showTracks:NO]; break;
        case 1: [controls showTracks:YES]; break;
        case 49: [controls toggle:nil]; break;
        case 123:
        case 124:
            if (controls.duration <= 0) break;
            if (!_seekKey && !controls.stats.seekStart) controls.keyTarget = controls.position;
            _seekKey = event.keyCode;
            controls.previewingKey = YES;
            controls.keyTarget = MIN(controls.duration, MAX(0, controls.keyTarget + (_seekKey == 123 ? -step : step)));
            [controls feedback:timestamp(controls.keyTarget)];
            break;
        case 125: [controls adjustVolume:controls.volume-5]; break;
        case 126: [controls adjustVolume:controls.volume+5]; break;
        case 46: [controls mute:nil]; break;
        case 3: [controls full:nil]; break;
        case 53:
            if (_seekKey) {
                _seekKey = 0;
                controls.previewingKey = NO;
                controls.notice = nil;
                [controls setNeedsDisplay:YES];
            } else if (card) dismissCard();
            else if (skipButton) hideSkip();
            else if (!controls.stats.hidden) [controls hideStats];
            else if (controls.ratePanel) [controls.ratePanel removeFromSuperview];
            else if (controls.panel) [controls.panel removeFromSuperview];
            else [controls back:nil];
            break;
        default: [super keyDown:event];
    }
}
- (void)scrollWheel:(NSEvent *)event {
    // Lock each gesture to one axis and issue just one seek when the fingers lift.
    if (event.momentumPhase != NSEventPhaseNone) return;
    double dx = event.scrollingDeltaX, dy = event.scrollingDeltaY;
    if (event.phase == NSEventPhaseCancelled) { _axis = 0; return; }
    if (event.phase == NSEventPhaseBegan || event.phase == NSEventPhaseNone) _axis = 0;
    if (!_axis && (dx || dy)) {
        _axis = fabs(dx) > fabs(dy) ? 1 : 2;
        _swipe = controls.position;
    }
    if (_axis == 1 && controls.duration > 0) {
        _swipe = MIN(controls.duration, MAX(0, _swipe - dx*(event.hasPreciseScrollingDeltas ? 0.15 : 5)));
        [controls feedback:timestamp(_swipe)];
        if (event.phase == NSEventPhaseEnded || event.phase == NSEventPhaseNone) [controls seekTo:_swipe];
    } else if (_axis == 2 && dy) {
        [controls adjustVolume:controls.volume + dy*(event.hasPreciseScrollingDeltas ? 0.15 : 5)];
    }
    if (event.phase == NSEventPhaseEnded) _axis = 0;
}
@end

static void cleanup(void) {
    endNowPlaying();
    if (movementMonitor) {
        [NSEvent removeMonitor:movementMonitor];
        movementMonitor = nil;
        window.acceptsMouseMovedEvents = acceptedMoves;
        [NSCursor setHiddenUntilMouseMoves:NO];
    }
    if (video) [NSObject cancelPreviousPerformRequestsWithTarget:video];
    if (renderer) {
        [glContext makeCurrentContext];
        mpv_render_context_set_update_callback(renderer, NULL, NULL);
        mpv_render_context_free(renderer);
        renderer = NULL;
        [NSOpenGLContext clearCurrentContext];
    }
    [spinner stopAnimation:nil];
    spinner = nil;
    waitView = nil;
    waitLabel = torrentLabel = nil;
    [overlay removeFromSuperview];
    if (previous) [window makeFirstResponder:previous];
    previous = nil;
    window = nil;
    video = nil;
    glContext = nil;
    glFormat = nil;
    overlay = nil;
    controls = nil;
    if (player) {
        mpv_handle *old = player;
        player = NULL;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{ mpv_terminate_destroy(old); });
    }
}

// One stream per overlay. Keep extra headroom for the rest of an unstable
// session so a full cache (idle reads) cannot cause oscillation.
static struct {
    double bytesPerSecond, nextSample;
    int slowSamples;
    BOOL expanded;
} cacheState;

static void setForwardSeconds(double seconds) {
    const int64_t mib = 1024 * 1024;
    int64_t limit = MIN(192 * mib, MAX(32 * mib, cacheState.bytesPerSecond * seconds));
    mpv_set_property(player, "demuxer-max-bytes", MPV_FORMAT_INT64, &limit);
}

static void sizeForwardCache(void) {
    memset(&cacheState, 0, sizeof(cacheState));
    if ([controls.config[@"baseline"] boolValue]) return;
    double duration = 0;
    int64_t bytes = 0;
    if (mpv_get_property(player, "duration", MPV_FORMAT_DOUBLE, &duration) < 0 ||
        !isfinite(duration) || duration <= 0 ||
        mpv_get_property(player, "file-size", MPV_FORMAT_INT64, &bytes) < 0 || bytes <= 0) return;
    cacheState.bytesPerSecond = bytes / duration;
    setForwardSeconds(36);
    if ([controls.config[@"fixed"] boolValue]) cacheState.bytesPerSecond = 0;
    cacheState.nextSample = uptime() + 1;
}

static void adaptForwardCache(void) {
    if (!cacheState.bytesPerSecond || cacheState.expanded || uptime() < cacheState.nextSample) return;
    cacheState.nextSample = uptime() + 1;
    double buffer = metric("demuxer-cache-duration");
    double speed = metric("cache-speed");
    // A low read rate is expected when paused, seeking, near EOF or already full.
    if (controls.paused || controls.stats.seekStart || controls.duration - controls.position < 36 ||
        !(buffer >= 0 && buffer < 8 && speed >= 0 && speed < cacheState.bytesPerSecond * controls.playbackRate * 1.25)) {
        cacheState.slowSamples = 0;
        return;
    }
    if (++cacheState.slowSamples >= 2) {
        setForwardSeconds(60);
        cacheState.expanded = YES;
    }
}

// The stream broke off or nothing arrives. While the swarm delivers data, wait for it.
static struct {
    double since, highWater, loadBegan;
    BOOL alive, reloading;
} stream;
static char *streamURL;
static double startFrom;
static NSString *keptAudio, *keptSubs; // chosen before the stream is opened again

static int waitKind(void) { // 0 none, 1 start, 2 seek, 3 stall
    if (!revealed) return 1;
    if (controls.stats.seekStart) return 2;
    return stream.reloading || controls.stats.buffering ? 3 : 0;
}

#include "NowPlaying.h"

// How much to collect before playing, as StreamLoadControl does on Android. libmpv goes on
// after a second of data, so a slow stream would stop again at once.
static struct {
    double since, initial, firstData, firstAhead, seek;
    int fast;
    BOOL deficit;
} refill;

static double queued(void) {
    double value = metric("demuxer-cache-duration");
    return value > 0 ? value / controls.playbackRate : 0;
}

static double baseReserve(int kind, double demand, double read) {
    BOOL known = demand > 0 && read > 0, slow = known && read < demand * 1.25;
    if (kind == 2) return !known ? 1.5 : slow ? 2.5 : demand >= 2e6 ? 1.8 : 0.9;
    if (kind == 3) return slow ? 5 : 3;
    return !known ? 1.5 : read >= demand * 2 ? 0.9 : slow ? 3 : 1.5;
}

// Judge the new place on its own: the speed before the seek may describe a full, idle buffer.
static double seekReserve(double base, double delay, double elapsed, double gained, BOOL heavy) {
    // A delayed range may arrive in a fast burst followed by another gap.
    if (delay >= 1) return 4.5;
    if (elapsed < 0.25) return base;
    if (gained >= elapsed * 2.5) return heavy ? 1.4 : 0.75;
    if (gained < elapsed * 1.25) return 4.5;
    return heavy ? 1.8 : 0.9;
}

static double reserve(double ahead) {
    int kind = waitKind();
    double now = uptime(), demand = cacheState.bytesPerSecond * controls.playbackRate;
    double target = baseReserve(kind, demand, metric("cache-speed"));
    if (ahead <= 0) return target;
    if (kind == 2) {
        if (refill.seek != controls.stats.seekStart) {
            memset(&refill, 0, sizeof(refill));
            refill.seek = controls.stats.seekStart;
            refill.firstData = now;
            refill.firstAhead = ahead;
        }
        target = seekReserve(target, refill.firstData - refill.seek, now - refill.firstData,
                             ahead - refill.firstAhead, demand <= 0 || demand >= 2e6);
    }
    // One fast batch after a long pause is not a recovery yet.
    if (!refill.since || ahead < refill.initial) {
        refill.since = now;
        refill.initial = ahead;
        refill.fast = 0;
        refill.deficit = NO;
    }
    double elapsed = now - refill.since;
    if (elapsed >= 0.75) {
        double gained = ahead - refill.initial;
        refill.fast = gained >= 1.5 * elapsed ? refill.fast + 1 : 0;
        if (gained < elapsed) refill.deficit = YES;
        else if (refill.fast >= 2) refill.deficit = NO;
        refill.since = now;
        refill.initial = ahead;
    }
    return refill.deficit ? MAX(target, 8.5) : refill.fast >= 2 ? MIN(target, 3) : target;
}

static int waitPercent; // -1 = nothing has arrived
static BOOL enough(void) {
    if ([controls.config[@"immediate"] boolValue] || [controls.config[@"baseline"] boolValue]) return YES;
    double ahead = queued(), target = reserve(ahead);
    waitPercent = ahead > 0 ? MIN(99, (int)(100 * ahead / target)) : -1;
    // The buffer is full, the rest of the file is here, or the stream broke off (then eof-reached follows).
    BOOL full = [mpvText(@"demuxer-cache-idle") isEqual:@"yes"];
    if (ahead < target && !full && metric("duration") - metric("time-pos") > ahead * controls.playbackRate + 0.5) return NO;
    memset(&refill, 0, sizeof(refill));
    return YES;
}

static void hold(void) {
    if (holding || !revealed || controls.paused || [controls.config[@"immediate"] boolValue] ||
        [controls.config[@"baseline"] boolValue]) return;
    holding = YES;
    mpv_set_property_string(player, "pause", "yes");
}
static void stopWaiting(void) {
    holding = NO;
    [controls.stats restart];
    [controls.stats cachePaused:NO];
}

// "↓ 2.6 MB/s     Peers · 18", as TorrentStats.summary on Android.
static NSString *torrentSummary(void) {
    NSMutableArray *parts = [NSMutableArray array];
    NSLocale *locale = [NSLocale localeWithLocaleIdentifier:controls.config[@"locale"] ?: @"uk-UA"];
    if (torrentSpeed >= 0 && controls.config[@"torrentSpeed"])
        [parts addObject:fill(controls.config[@"torrentSpeed"], @[[[NSString alloc] initWithFormat:@"%.1f" locale:locale, torrentSpeed / 1048576]])];
    if (torrentPeers >= 0 && controls.config[@"torrentPeers"])
        [parts addObject:fill(controls.config[@"torrentPeers"], @[@((int)torrentPeers)])];
    return [parts componentsJoinedByString:@"     "];
}

static void showWait(void) {
    static double since;
    int kind = waitKind();
    if (kind < 2 || (controls.paused && !stream.reloading) || controls.previewingKey) since = 0;
    else if (!since) since = uptime();
    // Short waits would only flicker.
    BOOL visible = since && uptime() - since >= 0.3;
    if (waitView.hidden == !visible && !visible) return;
    waitView.hidden = !visible;
    if (!visible) return [spinner stopAnimation:nil];
    [spinner startAnimation:nil];
    NSString *text = controls.config[@"buffering"] ?: @"…";
    if (waitPercent > 0 && !stream.reloading) text = fill(controls.config[@"bufferingPercent"], @[@(waitPercent)]);
    if (kind == 2) text = [NSString stringWithFormat:@"%@   ·   %@", timestamp(controls.keyTarget), text];
    waitLabel.stringValue = text;
    torrentLabel.stringValue = torrentSummary();
    CGFloat width = ceil(waitLabel.fittingSize.width) + 4, below = torrentLabel.stringValue.length ? 24 : 0;
    CGFloat second = below ? ceil(torrentLabel.fittingSize.width) + 4 : 0, full = MAX(width + 64, second + 44);
    CGFloat left = (full - width - 64) / 2;
    spinner.frame = NSMakeRect(left+16,12+below,20,20);
    waitLabel.frame = NSMakeRect(left+46,12+below,width,20);
    torrentLabel.frame = NSMakeRect((full-second)/2,12,second,18);
    // The first line keeps its place when TorrServer answers.
    waitView.frame = NSMakeRect(NSMidX(overlay.bounds) - full/2, NSMidY(overlay.bounds) - 22 - below, full, 44 + below);
}

// Stop only a real stall. A paused stream or a growing buffer can wait indefinitely.
static BOOL stalled(void) {
    if (!waitKind() || (revealed && controls.paused)) {
        stream.since = 0;
        return NO;
    }
    double buffered = metric("demuxer-cache-time");
    BOOL sought = controls.stats.seekStart > stream.since; // another place has its own limit
    if (!stream.since || sought || buffered > stream.highWater) {
        stream.highWater = !sought && isfinite(buffered) ? buffered : -1;
        stream.since = uptime();
    }
    // Header, index and resume point may each wait for a large piece of a slow torrent.
    NSArray<NSNumber *> *limits = controls.config[@"patience"] ?: @[@60, @300]; // tests set their own
    return uptime() - stream.since >= limits[stream.alive].doubleValue;
}

static BOOL load(double from) {
    stream.loadBegan = uptime();
    mpv_set_property_string(player, "start", [@(from).stringValue UTF8String]);
    const char *command[] = {"loadfile", streamURL, NULL};
    return mpv_command_async(player, 0, command) >= 0;
}

// libmpv gives up after a few timeouts, but TorrServer is silent until a piece arrives.
// A quick refusal is a real error.
static BOOL reload(void) {
    if (!stream.alive || uptime() - stream.loadBegan < ([controls.config[@"patience"] count] ? 1 : 10)) return NO;
    double from = seekGoal >= 0 ? seekGoal : revealed ? controls.position : startFrom;
    seekGoal = -1;
    if (!stream.reloading) {
        keptAudio = mpvText(@"aid");
        keptSubs = mpvText(@"sid");
    }
    stream.reloading = YES;
    restarted = NO;
    return load(from);
}

static int pollPlayer(void) {
    if (stopped || !overlay.window) return finished ? 2 : 1;
    mpv_event *event;
    while ((event = mpv_wait_event(player, 0))->event_id != MPV_EVENT_NONE) {
        if (event->event_id == MPV_EVENT_VIDEO_RECONFIG || event->event_id == MPV_EVENT_FILE_LOADED)
            ((LumoPicture *)video.layer).dirtyColor = YES;
        if (event->event_id == MPV_EVENT_FILE_LOADED) {
            sizeForwardCache();
            if (stream.reloading && revealed) {
                mpv_set_property_string(player, "aid", keptAudio.UTF8String);
                mpv_set_property_string(player, "sid", keptSubs.UTF8String);
            } else {
                restoreTrack(controls.config, NO);
                restoreTrack(controls.config, YES);
            }
            readChapters(controls.config);
            [controls arrange];
            // No first frame would ever close the loading screen.
            if ([mpvText(@"vid") isEqual:@"no"]) return 3;
        }
        if (event->event_id == MPV_EVENT_PLAYBACK_RESTART) {
            restarted = YES;
            // The wait ends below, when enough has arrived.
            if (!correctSeek()) {
                landed = YES;
                if (stream.reloading) [controls.stats cachePaused:YES];
                stream.reloading = NO;
            }
        }
        if (event->event_id == MPV_EVENT_PROPERTY_CHANGE) {
            mpv_event_property *change = event->data;
            if (change->format == MPV_FORMAT_FLAG && change->data)
            {
                // libmpv takes a second of data for enough.
                if (*(int *)change->data) [controls.stats cachePaused:YES];
                if (controls.stats.buffering) hold();
                if (!*(int *)change->data && !holding) [controls.stats cachePaused:NO];
            }
        }
        if (event->event_id == MPV_EVENT_END_FILE) {
            mpv_event_end_file *end = event->data;
            if (end->reason == MPV_END_FILE_REASON_REDIRECT) continue;
            // Our own loadfile replaces the broken stream.
            if (end->reason == MPV_END_FILE_REASON_STOP) continue;
            if (end->reason == MPV_END_FILE_REASON_EOF && atEnd()) return 2;
            if (reload()) continue;
            return 3;
        }
    }
    if (presented) [(LumoPicture *)video.layer updateColor];
    if (!revealed && presented && restarted && enough()) {
        landed = NO;
        mpv_set_property_string(player, "pause", "no");
        controls.stats.firstFrame = uptime() - controls.stats.started;
        revealed = YES;
        [controls wake];
        [window makeFirstResponder:video];
        [NSAnimationContext runAnimationGroup:^(NSAnimationContext *ctx) {
            ctx.duration = 0.35;
            overlay.animator.alphaValue = 1;
        } completionHandler:nil];
    }
    if (stalled()) return 3;
    if (revealed && !stream.reloading && (landed || holding) && (landed || !controls.stats.seekStart)) {
        if (enough()) {
            BOOL held = holding;
            landed = NO;
            stopWaiting();
            if (held) mpv_set_property_string(player, "pause", "no");
        } else hold();
    }
    showWait();
    int ended = 0;
    mpv_get_property(player, "eof-reached", MPV_FORMAT_FLAG, &ended);
    // keep-open sends no END_FILE: a stream broken before its first frame would load forever.
    if (stream.reloading) ended = 0;
    if (!revealed) return ended && !presented && !reload() ? 3 : 0;
    double position, duration;
    // Keep the place while the stream is opened again.
    if (!stream.reloading && mpv_get_property(player, "time-pos", MPV_FORMAT_DOUBLE, &position) >= 0 &&
        mpv_get_property(player, "duration", MPV_FORMAT_DOUBLE, &duration) >= 0 && duration > 0) {
        controls.position = position;
        controls.duration = duration;
    }
    if (controls.previewingKey && !window.isKeyWindow) {
        ((LumoVideo *)video).seekKey = 0;
        controls.previewingKey = NO;
    }
    [controls tick];
    updateNowPlaying();
    adaptForwardCache();
    if (ended) {
        int status = endOfFile(controls.config);
        if (status == 3 && reload()) return 0;
        if (status) return status;
    } else {
        // Rewound during the countdown.
        if (card.deadline) {
            [card removeFromSuperview];
            card = nil;
        }
        offerDuringCredits(controls.config);
        offerSkip(controls.config);
    }
    [card tick:controls.config];
    if (stopped) return finished ? 2 : 1;
    return 0;
}

static BOOL start(NSView *host, const char *url, double from, NSDictionary *config) {
    double began = uptime();
    BOOL continuing = chosen != nil;
    // The speed is for the next episode, not for another film.
    static NSInteger lastSeries;
    NSInteger series = [config[@"series"] integerValue];
    if (!continuing || series != lastSeries) lastRate = 1;
    lastSeries = series;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        double saved = [NSUserDefaults.standardUserDefaults doubleForKey:VOLUME];
        if (saved > 0 && saved <= 100) lastVolume = saved;
    });
    stopped = presented = restarted = revealed = finished = holding = landed = NO;
    waitPercent = -1;
    memset(&refill, 0, sizeof(refill));
    menuOpened = creditsDismissed = skipOffered = NO;
    chosen = nil;
    seekGoal = -1;
    memset(&stream, 0, sizeof(stream));
    chapters = nil;
    episodes = config[@"episodes"];
    window = host.window;
    if (!window) return NO;
    BOOL fullscreen = (window.styleMask & NSWindowStyleMaskFullScreen) != 0;
    if (!continuing || !fullscreen) windowedBefore = !fullscreen;
    previous = window.firstResponder;
    player = mpv_create();
    if (!player) return NO;
    mpv_set_option_string(player, "msg-level", "all=no");
    // Demuxing the same place again after a track switch is up to desktop/replay.cjs. Keep this small:
    // libmpv downloads everything on the way of a forward seek shorter than this buffer.
    NSString *extension = [NSURL URLWithString:@(url)].pathExtension.lowercaseString;
    if ([extension isEqual:@"mkv"] && ![config[@"baseline"] boolValue])
        mpv_set_option_string(player, "stream-buffer-size", "4MiB");
    // Bound speculative reads until FILE_LOADED supplies the average bitrate.
    if (![config[@"baseline"] boolValue]) mpv_set_option_string(player, "demuxer-max-bytes", "32MiB");
    // Let the first frame establish the display color space before advancing the clock.
    mpv_set_option_string(player, "pause", "yes");
    // Hold the last frame under the countdown, and go on playing after a rewind from it.
    mpv_set_option_string(player, "keep-open", "yes");
    mpv_set_option_string(player, "keep-open-pause", "no");
    mpv_set_option_string(player, "alang", "ukr,uk");
    mpv_set_option_string(player, "sid", "no");
    mpv_set_option_string(player, "vo", "libmpv");
    mpv_set_option_string(player, "target-prim", "bt.709");
    mpv_set_option_string(player, "target-trc", "srgb");
    // Frames stay in video memory. Copying them doubles the CPU load on 4K, so it is only the fallback.
    mpv_set_option_string(player, "hwdec", "videotoolbox,videotoolbox-copy");
    mpv_set_option_string(player, "ytdl", "no");
    mpv_set_option_string(player, "start", [@(from).stringValue UTF8String]);
    if (mpv_initialize(player) < 0) return NO;
    restoreSubStyle();
    mpv_set_property(player, "speed", MPV_FORMAT_DOUBLE, &lastRate);

    overlay = [[LumoSurface alloc] initWithFrame:host.bounds];
    // Keep AppKit rendering while waiting for the first decoded video frame.
    overlay.alphaValue = 0.01;
    overlay.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    overlay.wantsLayer = YES;
    overlay.layer.backgroundColor = NSColor.blackColor.CGColor;
    overlay.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    [host addSubview:overlay positioned:NSWindowAbove relativeTo:nil];
    NSOpenGLPixelFormatAttribute attrs[] = {NSOpenGLPFAAccelerated, NSOpenGLPFADoubleBuffer,
        NSOpenGLPFAOpenGLProfile, NSOpenGLProfileVersion3_2Core,
        NSOpenGLPFAColorFloat, NSOpenGLPFAColorSize, 64, NSOpenGLPFAAlphaSize, 16, 0};
    glFormat = [[NSOpenGLPixelFormat alloc] initWithAttributes:attrs];
    if (glFormat) glContext = [[NSOpenGLContext alloc] initWithFormat:glFormat shareContext:nil];
    if (glContext) {
        mpv_set_property_string(player, "dither-depth", "no");
    } else {
        attrs[4] = 0;
        glFormat = [[NSOpenGLPixelFormat alloc] initWithAttributes:attrs];
        if (glFormat) glContext = [[NSOpenGLContext alloc] initWithFormat:glFormat shareContext:nil];
    }
    if (!glContext) return NO;
    video = [[LumoVideo alloc] initWithFrame:overlay.bounds];
    video.wantsLayer = YES;
    video.layer.contentsScale = window.backingScaleFactor;
    video.layer.needsDisplayOnBoundsChange = YES;
    video.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [overlay addSubview:video];
    [glContext makeCurrentContext];
    mpv_opengl_init_params gl = {lookup, NULL};
    mpv_render_param params[] = {{MPV_RENDER_PARAM_API_TYPE, MPV_RENDER_API_TYPE_OPENGL},
        {MPV_RENDER_PARAM_OPENGL_INIT_PARAMS, &gl}, {0}};
    if (mpv_render_context_create(&renderer, player, params) < 0) return NO;
    mpv_render_context_set_update_callback(renderer, redraw, NULL);

    spinner = [[NSProgressIndicator alloc] initWithFrame:NSMakeRect(16,12,20,20)];
    spinner.style = NSProgressIndicatorStyleSpinning;
    spinner.controlSize = NSControlSizeSmall;
    spinner.displayedWhenStopped = NO;

    controls = [[LumoControls alloc] initWithFrame:overlay.bounds];
    controls.startedFullscreen = !windowedBefore;
    controls.config = config;
    controls.stats.started = began;
    mpv_observe_property(player, 1, "paused-for-cache", MPV_FORMAT_FLAG);
    controls.title = config[@"title"] ?: @"Lumo";
    [overlay addSubview:controls];
    waitView = [[LumoPill alloc] initWithFrame:NSMakeRect(0,0,200,44)];
    waitView.hidden = YES;
    waitView.wantsLayer = YES;
    waitView.layer.cornerRadius = 22;
    waitView.layer.backgroundColor = [NSColor colorWithSRGBRed:0.065 green:0.075 blue:0.10 alpha:0.85].CGColor;
    waitView.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin | NSViewMinYMargin | NSViewMaxYMargin;
    waitLabel = [NSTextField labelWithString:@""];
    waitLabel.font = [NSFont monospacedDigitSystemFontOfSize:15 weight:NSFontWeightMedium];
    [waitView addSubview:waitLabel];
    torrentLabel = [NSTextField labelWithString:@""];
    torrentLabel.font = [NSFont monospacedDigitSystemFontOfSize:13 weight:NSFontWeightRegular];
    torrentLabel.textColor = [NSColor colorWithWhite:1 alpha:0.7];
    [waitView addSubview:torrentLabel];
    [waitView addSubview:spinner];
    [overlay addSubview:waitView];
    [controls showSound];
    acceptedMoves = window.acceptsMouseMovedEvents;
    window.acceptsMouseMovedEvents = YES;
    movementMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskMouseMoved | NSEventMaskKeyDown | NSEventMaskKeyUp handler:^NSEvent *(NSEvent *event) {
        if (!revealed || event.window != window) return event;
        // Escape: before AppKit consumes it to leave fullscreen. Other keys: the web page
        // or a clicked button may have the focus, but the player is what they are for.
        if (event.type == NSEventTypeKeyDown || event.type == NSEventTypeKeyUp) {
            if (event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption))
                return event;
            if (window.firstResponder != video) [window makeFirstResponder:video];
            if (event.type == NSEventTypeKeyUp) [video keyUp:event];
            else [video keyDown:event];
            return nil;
        }
        [controls point:[controls convertPoint:event.locationInWindow fromView:nil]];
        return event;
    }];
    free(streamURL);
    streamURL = strdup(url);
    startFrom = from;
    return load(from);
}

// Electron supplies the NSView pointer in a pointer-sized Buffer.
static napi_value openPlayer(napi_env env, napi_callback_info info) {
    size_t count = 4, size = 0, length = 0;
    napi_value args[4];
    void *bytes = NULL;
    double from;
    napi_get_cb_info(env, info, &count, args, NULL, NULL);
    if (player || count != 4 || napi_get_buffer_info(env, args[0], &bytes, &size) != napi_ok ||
        size != sizeof(void *) || napi_get_value_double(env, args[2], &from) != napi_ok ||
        napi_get_value_string_utf8(env, args[1], NULL, 0, &length) != napi_ok) {
        napi_throw_error(env, NULL, "Invalid player session");
        return NULL;
    }
    char *url = malloc(length+1);
    napi_get_value_string_utf8(env, args[1], url, length+1, &length);
    size_t sizeJSON = 0;
    napi_get_value_string_utf8(env, args[3], NULL, 0, &sizeJSON);
    NSMutableData *data = [NSMutableData dataWithLength:sizeJSON+1];
    napi_get_value_string_utf8(env, args[3], data.mutableBytes, data.length, NULL);
    data.length = sizeJSON;
    NSDictionary *config = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    BOOL ok = [config isKindOfClass:NSDictionary.class] && start((__bridge NSView *)*(void **)bytes, url, from, config);
    free(url);
    if (!ok) {
        cleanup();
        napi_throw_error(env, NULL, "libmpv");
    }
    return NULL;
}

static napi_value poll(napi_env env, napi_callback_info info) {
    napi_value result, value;
    size_t count = 7;
    napi_value args[7];
    napi_get_cb_info(env, info, &count, args, NULL, NULL);
    double alive = 0;
    if (count > 6) napi_get_value_double(env, args[6], &alive);
    stream.alive = alive > 0;
    torrentSpeed = torrentPeers = -1;
    if (count > 1) {
        napi_get_value_double(env, args[0], &torrentSpeed);
        napi_get_value_double(env, args[1], &torrentPeers);
    }
    if (!controls.stats.hidden) {
        double fields[6] = {-1,-1,-1,-1,-1,-1};
        for (size_t i = 0; i < count && i < 6; i++)
            napi_get_value_double(env, args[i], &fields[i]);
        LumoStats *stats = controls.stats;
        stats.speed = fields[0];
        stats.peers = fields[1];
        stats.upload = fields[2];
        stats.seeders = fields[3];
        stats.loaded = fields[4];
        stats.total = fields[5];
        stats.expanded = cacheState.expanded;
    }
    int status = player ? pollPlayer() : 1;
    int64_t percent = -1;
    if (!status && !revealed) percent = waitPercent;
    BOOL playing = !status && revealed && !controls.paused && !controls.stats.buffering;
    // The rest of this file is here: the next episode may use the network.
    BOOL prepareNext = !status && card && !card.deadline &&
        controls.position + metric("demuxer-cache-duration") >= controls.duration - 2;
    BOOL benchmark = [controls.config[@"benchmark"] boolValue];
    double buffer = 0;
    if (benchmark && !status)
        mpv_get_property(player, "demuxer-cache-duration", MPV_FORMAT_DOUBLE, &buffer);
    double fields[] = {status, controls.position * 1000, controls.duration * 1000,
                       revealed, percent, !controls.stats.hidden,
                       controls.stats.firstFrame, buffer, controls.stats.stalls,
                       controls.stats.stalled + (controls.stats.stallStart ? uptime() - controls.stats.stallStart : 0),
                       cacheState.expanded, menuOpened, playing, prepareNext,
                       status ? 0 : waitKind(), status ? 0 : metric("cache-speed")};
    if (status) cleanup();
    size_t length = sizeof(fields) / sizeof(fields[0]);
    napi_create_array_with_length(env, length, &result);
    for (size_t i=0; i<length; i++) {
        napi_create_double(env, fields[i], &value);
        napi_set_element(env, result, i, value);
    }
    if (status && chosen) {
        napi_create_string_utf8(env, chosen.UTF8String, NAPI_AUTO_LENGTH, &value);
        napi_set_element(env, result, length, value);
    }
    return result;
}

static napi_value stop(napi_env env, napi_callback_info info) {
    stopped = YES;
    return poll(env, info);
}

// Another season was found, or the names have arrived.
static napi_value updateEpisodes(napi_env env, napi_callback_info info) {
    size_t count = 1, size = 0;
    napi_value args[1];
    napi_get_cb_info(env, info, &count, args, NULL, NULL);
    if (!player || count != 1 || napi_get_value_string_utf8(env, args[0], NULL, 0, &size) != napi_ok) return NULL;
    NSMutableData *data = [NSMutableData dataWithLength:size+1];
    napi_get_value_string_utf8(env, args[0], data.mutableBytes, data.length, NULL);
    data.length = size;
    NSDictionary *menu = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    // The countdown already names its episode.
    if ([menu isKindOfClass:NSDictionary.class] && !card) [controls updateEpisodes:menu];
    return NULL;
}

// The same path as a media key, for the tests: (command, value). Returns "sid speed volume sub-scale".
static napi_value sendRemote(napi_env env, napi_callback_info info) {
    size_t count = 2;
    napi_value args[2];
    double fields[2] = {-1, 0};
    napi_get_cb_info(env, info, &count, args, NULL, NULL);
    for (size_t i = 0; i < count && i < 2; i++) napi_get_value_double(env, args[i], &fields[i]);
    remote(fields[0], fields[1]);
    if (!player) return NULL;
    napi_value state;
    NSString *text = [NSString stringWithFormat:@"%@ %g %g %g", mpvText(@"sid"), metric("speed"), metric("volume"), metric("sub-scale")];
    napi_create_string_utf8(env, text.UTF8String, NAPI_AUTO_LENGTH, &state);
    return state;
}

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        { .utf8name="open", .method=openPlayer },
        { .utf8name="poll", .method=poll },
        { .utf8name="stop", .method=stop },
        { .utf8name="episodes", .method=updateEpisodes },
        { .utf8name="remote", .method=sendRemote }
    };
    napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods);
    return exports;
}
