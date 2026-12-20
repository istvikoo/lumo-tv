#import <Cocoa/Cocoa.h>
#import <OpenGL/gl.h>
#include <dlfcn.h>
#include <mpv/client.h>
#include <mpv/render_gl.h>

#include <node_api.h>

// One native overlay inside Electron's existing NSView. All AppKit calls run on the main thread.
static NSView *overlay;
static NSOpenGLView *video;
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
static NSSlider *timeline;
static NSTextField *clockLabel;
static NSButton *pauseButton;

static void *lookup(void *ctx, const char *name) { return dlsym(RTLD_DEFAULT, name); }
static void redraw(void *ctx) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (renderer) [video setNeedsDisplay:YES];
    });
}

static NSString *timestamp(int seconds) {
    return [NSString stringWithFormat:@"%d:%02d:%02d", seconds/3600, seconds/60%60, seconds%60];
}

@interface LumoVideo : NSOpenGLView
@end

@implementation LumoVideo
- (BOOL)acceptsFirstResponder { return YES; }
- (void)drawRect:(NSRect)rect {
    if (!renderer) return;
    [self.openGLContext makeCurrentContext];
    NSSize size = [self convertRectToBacking:self.bounds].size;
    if (!size.width || !size.height) return;
    mpv_opengl_fbo target = {0, (int)size.width, (int)size.height, 0};
    int flip = 1;
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_OPENGL_FBO, &target}, {MPV_RENDER_PARAM_FLIP_Y, &flip}, {0}
    };
    mpv_render_frame_info info = {0};
    mpv_render_context_get_info(renderer, (mpv_render_param){MPV_RENDER_PARAM_NEXT_FRAME_INFO, &info});
    mpv_render_context_render(renderer, params);
    [self.openGLContext flushBuffer];
    if (info.flags & MPV_RENDER_FRAME_INFO_PRESENT) presented = YES;
}
- (void)toggle:(id)sender { mpv_command_string(player, "cycle pause"); }
- (void)full:(id)sender { [window toggleFullScreen:nil]; }
- (void)seek:(NSSlider *)slider {
    double pos = slider.doubleValue;
    mpv_set_property_async(player, 0, "time-pos", MPV_FORMAT_DOUBLE, &pos);
    [window makeFirstResponder:self];
}
- (void)mouseDown:(NSEvent *)event {
    if (event.clickCount == 2) [self full:nil];
}
- (void)keyDown:(NSEvent *)event {
    switch (event.keyCode) {
        case 49: [self toggle:nil]; break;
        case 123: mpv_command_string(player, "seek -10 relative+exact"); break;
        case 124: mpv_command_string(player, "seek 10 relative+exact"); break;
        case 3: [self full:nil]; break;
        case 53:
            if (window.styleMask & NSWindowStyleMaskFullScreen) [self full:nil];
            else [self back:nil];
            break;
        default: [super keyDown:event];
    }
}
- (void)back:(id)sender { stopped = YES; }
@end

static void cleanup(void) {
    if (renderer) {
        [video.openGLContext makeCurrentContext];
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
    overlay = nil;
    timeline = nil;
    pauseButton = nil;
    clockLabel = nil;
    if (player) {
        mpv_handle *old = player;
        player = NULL;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{ mpv_terminate_destroy(old); });
    }
}

static int pollPlayer(void) {
    if (stopped || !overlay.window) return 1;
    mpv_event *event;
    while ((event = mpv_wait_event(player, 0))->event_id != MPV_EVENT_NONE) {
        if (event->event_id == MPV_EVENT_PLAYBACK_RESTART) restarted = YES;
        if (event->event_id == MPV_EVENT_END_FILE) {
            mpv_event_end_file *end = event->data;
            if (end->reason == MPV_END_FILE_REASON_REDIRECT) continue;
            return end->reason == MPV_END_FILE_REASON_EOF ? 2 : 3;
        }
    }
    if (!revealed && presented && restarted) {
        revealed = YES;
        [window makeFirstResponder:video];
        [NSAnimationContext runAnimationGroup:^(NSAnimationContext *ctx) {
            ctx.duration = 0.35;
            overlay.animator.alphaValue = 1;
        } completionHandler:nil];
    }
    int buffering = 0;
    mpv_get_property(player, "paused-for-cache", MPV_FORMAT_FLAG, &buffering);
    if (revealed && buffering) [spinner startAnimation:nil];
    else [spinner stopAnimation:nil];
    if (!revealed) return 0;
    double position, duration;
    int paused = 0;
    mpv_get_property(player, "pause", MPV_FORMAT_FLAG, &paused);
    pauseButton.title = paused ? @"▶" : @"Ⅱ";
    if (mpv_get_property(player, "time-pos", MPV_FORMAT_DOUBLE, &position) < 0 ||
        mpv_get_property(player, "duration", MPV_FORMAT_DOUBLE, &duration) < 0 || duration <= 0) return 0;
    timeline.enabled = YES;
    timeline.maxValue = duration;
    timeline.doubleValue = position;
    clockLabel.stringValue = [NSString stringWithFormat:@"%@ / %@", timestamp(position), timestamp(duration)];
    return 0;
}

static BOOL start(NSView *host, const char *url, double from) {
    stopped = presented = restarted = revealed = NO;
    window = host.window;
    if (!window) return NO;
    previous = window.firstResponder;
    player = mpv_create();
    if (!player) return NO;
    mpv_set_option_string(player, "msg-level", "all=no");
    mpv_set_option_string(player, "vo", "libmpv");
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
        NSOpenGLPFAOpenGLProfile, NSOpenGLProfileVersion3_2Core, 0};
    video = [[LumoVideo alloc] initWithFrame:NSMakeRect(0,44,width,overlay.bounds.size.height-44)
        pixelFormat:[[NSOpenGLPixelFormat alloc] initWithAttributes:attrs]];
    video.wantsBestResolutionOpenGLSurface = YES;
    video.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [overlay addSubview:video];
    if (!video.openGLContext) return NO;
    [video.openGLContext makeCurrentContext];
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

    NSButton *back = [NSButton buttonWithTitle:@"←" target:video action:@selector(back:)];
    back.frame = NSMakeRect(8,6,48,30);
    pauseButton = [NSButton buttonWithTitle:@"Ⅱ" target:video action:@selector(toggle:)];
    pauseButton.frame = NSMakeRect(60,6,48,30);
    timeline = [NSSlider sliderWithTarget:video action:@selector(seek:)];
    timeline.frame = NSMakeRect(116,12,width-362,20);
    timeline.autoresizingMask = NSViewWidthSizable;
    timeline.enabled = NO;
    timeline.continuous = NO;
    clockLabel = [NSTextField labelWithString:@"…"];
    clockLabel.font = [NSFont monospacedDigitSystemFontOfSize:13 weight:NSFontWeightRegular];
    clockLabel.frame = NSMakeRect(width-230,12,170,20);
    clockLabel.autoresizingMask = NSViewMinXMargin;
    NSButton *full = [NSButton buttonWithTitle:@"⛶" target:video action:@selector(full:)];
    full.frame = NSMakeRect(width-56,6,48,30);
    full.autoresizingMask = NSViewMinXMargin;
    for (NSView *v in @[back, pauseButton, timeline, clockLabel, full]) [overlay addSubview:v];
    const char *load[] = {"loadfile", url, NULL};
    return mpv_command_async(player, 0, load) >= 0;
}

// Electron supplies the NSView pointer in a pointer-sized Buffer.
static napi_value openPlayer(napi_env env, napi_callback_info info) {
    size_t count = 3, size = 0, length = 0;
    napi_value args[3];
    void *bytes = NULL;
    double from;
    napi_get_cb_info(env, info, &count, args, NULL, NULL);
    if (player || count != 3 || napi_get_buffer_info(env, args[0], &bytes, &size) != napi_ok ||
        size != sizeof(void *) || napi_get_value_double(env, args[2], &from) != napi_ok ||
        napi_get_value_string_utf8(env, args[1], NULL, 0, &length) != napi_ok) {
        napi_throw_error(env, NULL, "Invalid player session");
        return NULL;
    }
    char *url = malloc(length+1);
    napi_get_value_string_utf8(env, args[1], url, length+1, &length);
    BOOL ok = start((__bridge NSView *)*(void **)bytes, url, from);
    free(url);
    if (!ok) {
        cleanup();
        napi_throw_error(env, NULL, "libmpv");
    }
    return NULL;
}

static napi_value poll(napi_env env, napi_callback_info info) {
    napi_value result, value;
    int status = player ? pollPlayer() : 1;
    int64_t percent = -1;
    if (!status && !revealed) mpv_get_property(player, "cache-buffering-state", MPV_FORMAT_INT64, &percent);
    double fields[] = {status, timeline.doubleValue * 1000, timeline.enabled ? timeline.maxValue * 1000 : 0,
                       revealed, percent};
    if (status) cleanup();
    napi_create_array_with_length(env, 5, &result);
    for (int i=0; i<5; i++) {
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
