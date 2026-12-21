#import <Cocoa/Cocoa.h>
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
static BOOL stopped, presented, restarted, revealed;
static NSProgressIndicator *spinner;

// While the web loading screen is visible, let its Back button receive clicks.
@interface LumoSurface : NSView
@end
@implementation LumoSurface
- (NSView *)hitTest:(NSPoint)point { return revealed ? [super hitTest:point] : nil; }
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

#include "Controls.h"

@interface LumoVideo : NSView
@property double swipe, lastKey;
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
    [controls feedback:picture.forceSDR ? @"SDR" : (controls.config[@"autoMode"] ?: @"Auto")];
}
- (void)click {
    if (self == video) [controls toggle:nil];
}
- (void)mouseDown:(NSEvent *)event {
    NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
    if (controls.range && !controls.hiddenControls &&
        NSPointInRect(point, NSMakeRect(NSWidth(self.bounds)-296,NSHeight(self.bounds)-80,125,28))) {
        [self toggleHDR];
        return;
    }
    [controls wake];
    [NSObject cancelPreviousPerformRequestsWithTarget:self];
    if (event.clickCount == 2) [controls full:nil];
    else if (event.clickCount == 1) [self performSelector:@selector(click) withObject:nil afterDelay:NSEvent.doubleClickInterval];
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
            } else if (!controls.stats.hidden) [controls hideStats];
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
    double bytesPerSecond, nextSample, startupBegan;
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

// Keep the cancellable loading screen up during a slow UHD start.
// Use the actual queued duration, including after resuming partway through a file.
static BOOL waitingForStartupBuffer(void) {
    if (!cacheState.bytesPerSecond || [controls.config[@"immediate"] boolValue]) return NO;
    double now = uptime();
    if (!cacheState.startupBegan) {
        if (!(metric("width") >= 3840 || metric("height") >= 2160)) return NO;
        cacheState.startupBegan = now;
    }
    double elapsed = now - cacheState.startupBegan;
    if (elapsed >= 5) return NO;
    double queued = metric("demuxer-cache-duration");
    if (!(queued >= 0 && queued < 3)) return NO;
    if (metric("duration") - metric("time-pos") <= queued + 0.5) return NO;
    if (elapsed >= 2.25 && queued >= 1.5) return NO;
    return !(queued >= 1 && metric("cache-speed") >= 1.6 * cacheState.bytesPerSecond);
}

static int pollPlayer(void) {
    if (stopped || !overlay.window) return 1;
    mpv_event *event;
    while ((event = mpv_wait_event(player, 0))->event_id != MPV_EVENT_NONE) {
        if (event->event_id == MPV_EVENT_VIDEO_RECONFIG || event->event_id == MPV_EVENT_FILE_LOADED)
            ((LumoPicture *)video.layer).dirtyColor = YES;
        if (event->event_id == MPV_EVENT_FILE_LOADED) {
            sizeForwardCache();
            restoreAudio(controls.config);
        }
        if (event->event_id == MPV_EVENT_PLAYBACK_RESTART) {
            restarted = YES;
            [controls.stats restart];
        }
        if (event->event_id == MPV_EVENT_PROPERTY_CHANGE) {
            mpv_event_property *change = event->data;
            if (change->format == MPV_FORMAT_FLAG && change->data)
                [controls.stats cachePaused:*(int *)change->data];
        }
        if (event->event_id == MPV_EVENT_END_FILE) {
            mpv_event_end_file *end = event->data;
            if (end->reason == MPV_END_FILE_REASON_REDIRECT) continue;
            return end->reason == MPV_END_FILE_REASON_EOF ? 2 : 3;
        }
    }
    if (presented) [(LumoPicture *)video.layer updateColor];
    if (!revealed && presented && restarted && !waitingForStartupBuffer()) {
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
    if (revealed && controls.stats.buffering) [spinner startAnimation:nil];
    else [spinner stopAnimation:nil];
    if (!revealed) return 0;
    double position, duration;
    if (mpv_get_property(player, "time-pos", MPV_FORMAT_DOUBLE, &position) >= 0 &&
        mpv_get_property(player, "duration", MPV_FORMAT_DOUBLE, &duration) >= 0 && duration > 0) {
        controls.position = position;
        controls.duration = duration;
    }
    if (controls.previewingKey && !window.isKeyWindow) {
        ((LumoVideo *)video).seekKey = 0;
        controls.previewingKey = NO;
    }
    [controls tick];
    adaptForwardCache();
    return 0;
}

static BOOL start(NSView *host, const char *url, double from, NSDictionary *config) {
    double began = uptime();
    stopped = presented = restarted = revealed = NO;
    window = host.window;
    if (!window) return NO;
    previous = window.firstResponder;
    player = mpv_create();
    if (!player) return NO;
    mpv_set_option_string(player, "msg-level", "all=no");
    // A track switch can make mpv demux the same MKV clusters again. Keep the
    // original bytes behind the demuxer (up to 192 MiB ahead plus seek margin).
    NSString *extension = [NSURL URLWithString:@(url)].pathExtension.lowercaseString;
    if ([extension isEqual:@"mkv"] && ![config[@"baseline"] boolValue])
        mpv_set_option_string(player, "stream-buffer-size", "256MiB");
    // Bound speculative reads until FILE_LOADED supplies the average bitrate.
    if (![config[@"baseline"] boolValue]) mpv_set_option_string(player, "demuxer-max-bytes", "32MiB");
    // Let the first frame establish the display color space before advancing the clock.
    mpv_set_option_string(player, "pause", "yes");
    mpv_set_option_string(player, "alang", "ukr,uk");
    mpv_set_option_string(player, "sid", "no");
    mpv_set_option_string(player, "vo", "libmpv");
    mpv_set_option_string(player, "target-prim", "bt.709");
    mpv_set_option_string(player, "target-trc", "srgb");
    mpv_set_option_string(player, "hwdec", "videotoolbox-copy");
    mpv_set_option_string(player, "ytdl", "no");
    mpv_set_option_string(player, "start", [@(from).stringValue UTF8String]);
    if (mpv_initialize(player) < 0) return NO;

    overlay = [[LumoSurface alloc] initWithFrame:host.bounds];
    // Keep AppKit rendering while waiting for the first decoded video frame.
    overlay.alphaValue = 0.01;
    overlay.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    overlay.wantsLayer = YES;
    overlay.layer.backgroundColor = NSColor.blackColor.CGColor;
    overlay.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    [host addSubview:overlay positioned:NSWindowAbove relativeTo:nil];
    CGFloat width = overlay.bounds.size.width;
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

    spinner = [[NSProgressIndicator alloc] initWithFrame:NSMakeRect(width/2-16, overlay.bounds.size.height/2-16, 32, 32)];
    spinner.style = NSProgressIndicatorStyleSpinning;
    spinner.displayedWhenStopped = NO;
    spinner.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin | NSViewMinYMargin | NSViewMaxYMargin;
    [overlay addSubview:spinner];

    controls = [[LumoControls alloc] initWithFrame:overlay.bounds];
    controls.startedFullscreen = (window.styleMask & NSWindowStyleMaskFullScreen) != 0;
    controls.config = config;
    controls.stats.started = began;
    mpv_observe_property(player, 1, "paused-for-cache", MPV_FORMAT_FLAG);
    controls.title = config[@"title"] ?: @"Lumo";
    [overlay addSubview:controls];
    acceptedMoves = window.acceptsMouseMovedEvents;
    window.acceptsMouseMovedEvents = YES;
    movementMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskMouseMoved | NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
        if (!revealed || event.window != window) return event;
        // Handle Escape before AppKit consumes it to leave fullscreen.
        if (event.type == NSEventTypeKeyDown) {
            if (event.keyCode != 53 || (event.modifierFlags & (NSEventModifierFlagCommand |
                NSEventModifierFlagControl | NSEventModifierFlagOption))) return event;
            [video keyDown:event];
            return nil;
        }
        [controls point:[controls convertPoint:event.locationInWindow fromView:nil]];
        return event;
    }];
    const char *load[] = {"loadfile", url, NULL};
    return mpv_command_async(player, 0, load) >= 0;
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
    size_t count = 6;
    napi_value args[6];
    napi_get_cb_info(env, info, &count, args, NULL, NULL);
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
    if (!status && !revealed) mpv_get_property(player, "cache-buffering-state", MPV_FORMAT_INT64, &percent);
    BOOL benchmark = [controls.config[@"benchmark"] boolValue];
    double buffer = 0;
    if (benchmark && !status)
        mpv_get_property(player, "demuxer-cache-duration", MPV_FORMAT_DOUBLE, &buffer);
    double fields[] = {status, controls.position * 1000, controls.duration * 1000,
                       revealed, percent, !controls.stats.hidden,
                       controls.stats.firstFrame, buffer, controls.stats.stalls,
                       controls.stats.stalled + (controls.stats.stallStart ? uptime() - controls.stats.stallStart : 0),
                       cacheState.expanded};
    if (status) cleanup();
    size_t length = benchmark ? sizeof(fields) / sizeof(fields[0]) : 6;
    napi_create_array_with_length(env, length, &result);
    for (size_t i=0; i<length; i++) {
        napi_create_double(env, fields[i], &value);
        napi_set_element(env, result, i, value);
    }
    return result;
}

static napi_value stop(napi_env env, napi_callback_info info) {
    stopped = YES;
    return poll(env, info);
}

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        { .utf8name="open", .method=openPlayer },
        { .utf8name="poll", .method=poll },
        { .utf8name="stop", .method=stop }
    };
    napi_define_properties(env, exports, 3, methods);
    return exports;
}
