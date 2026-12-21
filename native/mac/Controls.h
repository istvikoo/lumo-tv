// AppKit controls share the lifetime of the single active libmpv session.
static NSColor *accent(void) {
    return [NSColor colorWithSRGBRed:1 green:0.706 blue:0 alpha:1];
}

static void pill(NSRect rect, NSColor *color) {
    [color setFill];
    CGFloat radius = MIN(12, rect.size.height / 2);
    [[NSBezierPath bezierPathWithRoundedRect:rect xRadius:radius yRadius:radius] fill];
}

static void label(NSString *text, NSRect rect, CGFloat size, BOOL title) {
    NSMutableParagraphStyle *style = [NSMutableParagraphStyle new];
    style.alignment = title ? NSTextAlignmentLeft : NSTextAlignmentCenter;
    style.lineBreakMode = NSLineBreakByTruncatingTail;
    NSFont *font = title ? [NSFont systemFontOfSize:size weight:NSFontWeightSemibold]
                         : [NSFont monospacedDigitSystemFontOfSize:size weight:NSFontWeightMedium];
    [text drawInRect:rect withAttributes:@{NSFontAttributeName:font, NSForegroundColorAttributeName:NSColor.whiteColor,
                                          NSParagraphStyleAttributeName:style}];
}

static NSImage *symbol(NSString *name, CGFloat size) {
    NSImageSymbolConfiguration *config = [NSImageSymbolConfiguration configurationWithPointSize:size weight:NSFontWeightMedium];
    return [[NSImage imageWithSystemSymbolName:name accessibilityDescription:nil] imageWithSymbolConfiguration:config];
}

#include "Tracks.h"
#include "Stats.h"

@interface LumoControls : NSView
@property NSString *title, *resolution, *range;
@property (nonatomic, copy) NSDictionary *config;
@property (weak) LumoTracks *panel;
@property NSButton *pauseButton, *soundButton, *fullButton, *audioButton, *subsButton;
@property LumoStats *stats;
@property NSButton *infoButton;
@property double subtitlePosition, keyTarget;
@property BOOL previewingKey;
@property double position, duration, buffered, volume, preview, deadline, noticeUntil;
@property BOOL startedFullscreen, muted, paused, hiddenControls, draggingTime, draggingSound, hovering;
@property NSString *notice;
- (void)wake;
- (void)tick;
- (void)skip:(double)seconds;
- (void)adjustVolume:(double)value;
@end

static LumoControls *controls;

@implementation LumoControls
- (NSButton *)button:(NSString *)name size:(CGFloat)size action:(SEL)action x:(CGFloat)x y:(CGFloat)y {
    NSButton *button = [NSButton buttonWithImage:symbol(name, size) target:self action:action];
    button.bordered = NO;
    button.imageScaling = NSImageScaleNone;
    button.contentTintColor = NSColor.whiteColor;
    button.frame = NSMakeRect(x,y,48,48);
    [self addSubview:button];
    return button;
}

- (instancetype)initWithFrame:(NSRect)frame {
    if (!(self = [super initWithFrame:frame])) return nil;
    self.wantsLayer = YES;
    self.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    _volume = 100;
    NSButton *back = [self button:@"arrow.left" size:21 action:@selector(back:) x:20 y:frame.size.height-90];
    back.autoresizingMask = NSViewMinYMargin;
    _soundButton = [self button:@"speaker.wave.3.fill" size:18 action:@selector(mute:) x:20 y:18];
    NSButton *rewind = [self button:@"gobackward.10" size:24 action:@selector(rewind:) x:frame.size.width/2-92 y:18];
    _pauseButton = [self button:@"pause.fill" size:25 action:@selector(toggle:) x:frame.size.width/2-24 y:18];
    NSButton *forward = [self button:@"goforward.10" size:24 action:@selector(forward:) x:frame.size.width/2+44 y:18];
    for (NSButton *button in @[rewind, _pauseButton, forward])
        button.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin;
    _infoButton = [self button:@"info.circle" size:19 action:@selector(info:) x:frame.size.width-230 y:18];
    _infoButton.autoresizingMask = NSViewMinXMargin;
    _stats = [[LumoStats alloc] initWithFrame:NSZeroRect];
    [self addSubview:_stats];
    _audioButton = [self button:@"waveform" size:20 action:@selector(audio:) x:frame.size.width-176 y:18];
    _subsButton = [self button:@"captions.bubble" size:20 action:@selector(subs:) x:frame.size.width-122 y:18];
    _audioButton.autoresizingMask = _subsButton.autoresizingMask = NSViewMinXMargin;
    _fullButton = [self button:@"arrow.up.left.and.arrow.down.right" size:19 action:@selector(full:) x:frame.size.width-68 y:18];
    _fullButton.autoresizingMask = NSViewMinXMargin;
    return self;
}

- (void)setConfig:(NSDictionary *)config {
    _config = config;
    _stats.strings = config;
    _infoButton.toolTip = [NSString stringWithFormat:@"%@ (I)", config[@"info"] ?: @"Info"];
    _audioButton.toolTip = [NSString stringWithFormat:@"%@ (A)", config[@"audio"] ?: @"♪"];
    _subsButton.toolTip = [NSString stringWithFormat:@"%@ (S)", config[@"subs"] ?: @"CC"];
}

- (void)hideStats {
    _stats.hidden = YES;
    _infoButton.contentTintColor = NSColor.whiteColor;
    [self wake];
}
- (void)info:(id)sender {
    [self wake];
    [_panel removeFromSuperview];
    if (!_stats.hidden) return [self hideStats];
    [_stats resetHistory];
    _stats.hidden = NO;
    _infoButton.contentTintColor = accent();
    [_stats fit];
    [_stats sample];
    [_stats setNeedsDisplay:YES];
}
- (void)showTracks:(BOOL)subs {
    if (!_stats.hidden) [self hideStats];
    [self wake];
    BOOL close = _panel && _panel.subs == subs;
    [_panel removeFromSuperview];
    if (close) return;
    LumoTracks *menu = [[LumoTracks alloc] initWithHost:self config:_config subtitles:subs];
    [self addSubview:menu];
    _panel = menu;
}
- (void)audio:(id)sender { [self showTracks:NO]; }
- (void)subs:(id)sender { [self showTracks:YES]; }

- (NSRect)track { return NSMakeRect(110, 82, self.bounds.size.width-220, 4); }
- (NSRect)sound { return NSMakeRect(74, 40, 100, 4); }

- (void)drawRect:(NSRect)dirty {
    CGFloat w = self.bounds.size.width, h = self.bounds.size.height;
    NSGradient *shade = [[NSGradient alloc] initWithStartingColor:[NSColor colorWithWhite:0 alpha:0.87]
                                                    endingColor:[NSColor colorWithWhite:0 alpha:0]];
    [shade drawInRect:NSMakeRect(0,0,w,190) angle:90];
    [shade drawInRect:NSMakeRect(0,h-155,w,155) angle:270];
    label(_title, NSMakeRect(80,h-82,w-(_range ? 400 : 260),30), 21, YES);
    if (_range) {
        pill(NSMakeRect(w-296,h-80,125,28), [NSColor colorWithWhite:1 alpha:0.14]);
        label(_range, NSMakeRect(w-296,h-75,125,18), 13, NO);
    }
    if (_resolution) {
        pill(NSMakeRect(w-159,h-80,129,28), [NSColor colorWithWhite:1 alpha:0.14]);
        label(_resolution, NSMakeRect(w-159,h-75,129,18), 13, NO);
    }
    NSRect bar = self.track;
    double fraction = _duration > 0 ? MIN(1, MAX(0, _position/_duration)) : 0;
    if (_previewingKey && _duration > 0) fraction = _keyTarget/_duration;
    label(timestamp(_previewingKey ? _keyTarget : _position), NSMakeRect(20,73,82,20), 14, NO);
    label(timestamp(_duration), NSMakeRect(w-102,73,82,20), 14, NO);
    pill(bar, [NSColor colorWithWhite:1 alpha:0.25]);
    NSRect fill = bar;
    if (_duration > 0 && _buffered > 0) {
        fill.size.width *= MIN(1, (_position + _buffered)/_duration);
        pill(fill, [NSColor colorWithWhite:1 alpha:0.44]);
    }
    fill.size.width = bar.size.width * (_draggingTime ? _preview : fraction);
    pill(fill, accent());
    pill(NSMakeRect(NSMaxX(fill)-6,78,12,12), accent());
    if (_hovering && _duration > 0) {
        CGFloat x = bar.origin.x + _preview*bar.size.width;
        pill(NSMakeRect(x-43,103,86,30), [NSColor colorWithWhite:0.05 alpha:0.9]);
        label(timestamp(_preview*_duration), NSMakeRect(x-43,108,86,20), 14, NO);
    }
    NSRect sound = self.sound;
    pill(sound, [NSColor colorWithWhite:1 alpha:0.3]);
    sound.size.width *= _muted ? 0 : _volume/100;
    pill(sound, NSColor.whiteColor);
    pill(NSMakeRect(NSMaxX(sound)-5,37,10,10), NSColor.whiteColor);
    if (_notice) {
        pill(NSMakeRect(w/2-65,h/2+40,130,44), [NSColor colorWithWhite:0 alpha:0.72]);
        label(_notice, NSMakeRect(w/2-65,h/2+50,130,24), 17, NO);
    }
}

- (void)wake {
    _deadline = NSProcessInfo.processInfo.systemUptime + 3;
    if (_hiddenControls) {
        _hiddenControls = NO;
        [NSCursor setHiddenUntilMouseMoves:NO];
        self.animator.alphaValue = 1;
    }
}

- (void)tick {
    double now = NSProcessInfo.processInfo.systemUptime;
    if (_notice && !_previewingKey && now > _noticeUntil) {
        _notice = nil;
        [self setNeedsDisplay:YES];
    }
    int paused = 0;
    mpv_get_property(player, "pause", MPV_FORMAT_FLAG, &paused);
    if (_paused != paused) {
        _paused = paused;
        _pauseButton.image = symbol(paused ? @"play.fill" : @"pause.fill", 25);
        [self wake];
    }
    if (_panel || !_stats.hidden || _previewingKey) [self wake];
    [_stats sample];
    _audioButton.contentTintColor = _panel && !_panel.subs ? accent() : NSColor.whiteColor;
    _subsButton.contentTintColor = _panel.subs ? accent() : NSColor.whiteColor;
    if (!_paused && !_hiddenControls && !_draggingTime && !_draggingSound && now > _deadline) {
        _hiddenControls = YES;
        self.animator.alphaValue = 0;
        if (window.isKeyWindow && NSPointInRect(window.mouseLocationOutsideOfEventStream, overlay.frame))
            [NSCursor setHiddenUntilMouseMoves:YES];
    }
    // Leave room for the timeline only while the controls are visible.
    double pos = _hiddenControls ? 100 : MAX(70, 100 - 12000 / MAX(1, NSHeight(self.bounds)));
    if (pos != _subtitlePosition) {
        _subtitlePosition = pos;
        mpv_set_property_async(player, 0, "sub-pos", MPV_FORMAT_DOUBLE, &pos);
    }
    if (_hiddenControls) return;
    if (!_resolution) {
        int64_t width = 0, height = 0;
        mpv_get_property(player, "width", MPV_FORMAT_INT64, &width);
        mpv_get_property(player, "height", MPV_FORMAT_INT64, &height);
        if (width > 0 && height > 0) {
            _resolution = [NSString stringWithFormat:@"%lld × %lld", width, height];
            [self setNeedsDisplay:YES];
        }
    }
    _buffered = 0;
    mpv_get_property(player, "demuxer-cache-duration", MPV_FORMAT_DOUBLE, &_buffered);
    BOOL full = (window.styleMask & NSWindowStyleMaskFullScreen) != 0;
    if (_fullButton.tag != full) {
        _fullButton.tag = full;
        _fullButton.image = symbol(full ? @"arrow.down.right.and.arrow.up.left" : @"arrow.up.left.and.arrow.down.right", 19);
    }
    [self setNeedsDisplayInRect:NSMakeRect(0,0,self.bounds.size.width,140)];
}

- (void)feedback:(NSString *)text {
    [self wake];
    _notice = text;
    _noticeUntil = NSProcessInfo.processInfo.systemUptime + 0.9;
    [self setNeedsDisplay:YES];
}

- (void)seekTo:(double)target {
    if (_duration <= 0) return;
    target = MIN(_duration, MAX(0, target));
    _keyTarget = target;
    [_stats beginSeek];
    mpv_set_property_async(player, 0, "time-pos", MPV_FORMAT_DOUBLE, &target);
    [self feedback:timestamp(target)];
}
- (void)skip:(double)seconds { [self seekTo:_position+seconds]; }
- (void)rewind:(id)sender { [self skip:-10]; }
- (void)forward:(id)sender { [self skip:10]; }
- (void)back:(id)sender {
    if (stopped) return;
    stopped = YES;
    if (!_startedFullscreen && (window.styleMask & NSWindowStyleMaskFullScreen))
        [window toggleFullScreen:nil];
}
- (void)toggle:(id)sender {
    [self wake];
    mpv_command_string(player, "cycle pause");
}
- (void)full:(id)sender {
    [self wake];
    [window toggleFullScreen:nil];
}
- (void)updateSound {
    int mute = _muted;
    mpv_set_property_async(player, 0, "mute", MPV_FORMAT_FLAG, &mute);
    mpv_set_property_async(player, 0, "volume", MPV_FORMAT_DOUBLE, &_volume);
    _soundButton.image = symbol(_muted || !_volume ? @"speaker.slash.fill" :
        _volume < 35 ? @"speaker.wave.1.fill" : _volume < 70 ? @"speaker.wave.2.fill" : @"speaker.wave.3.fill", 18);
    [self feedback:[NSString stringWithFormat:@"%.0f %%", _muted ? 0 : _volume]];
}
- (void)adjustVolume:(double)value {
    _volume = MIN(100, MAX(0, value));
    _muted = NO;
    [self updateSound];
}
- (void)mute:(id)sender {
    _muted = !_muted;
    [self updateSound];
}

- (void)point:(NSPoint)p {
    [self wake];
    BOOL wasHovering = _hovering;
    _hovering = _draggingTime || NSPointInRect(p, NSInsetRect(self.track,-6,-12));
    if (_hovering) _preview = MIN(1, MAX(0, (p.x-NSMinX(self.track))/NSWidth(self.track)));
    if (_draggingSound) [self adjustVolume:p.x-NSMinX(self.sound)];
    if (wasHovering || _hovering) [self setNeedsDisplayInRect:NSMakeRect(0,0,self.bounds.size.width,140)];
}
- (void)mouseDown:(NSEvent *)event {
    if (_panel) {
        [_panel removeFromSuperview];
        [self wake];
        return;
    }
    NSPoint p = [self convertPoint:event.locationInWindow fromView:nil];
    _draggingTime = NSPointInRect(p, NSInsetRect(self.track,-6,-12));
    _draggingSound = NSPointInRect(p, NSInsetRect(self.sound,-5,-12));
    if (_draggingTime || _draggingSound) [self point:p];
    else [video mouseDown:event];
}
- (void)mouseDragged:(NSEvent *)event {
    [self point:[self convertPoint:event.locationInWindow fromView:nil]];
}
- (void)mouseUp:(NSEvent *)event {
    if (_draggingTime || _draggingSound) [self point:[self convertPoint:event.locationInWindow fromView:nil]];
    if (_draggingTime) [self seekTo:_preview*_duration];
    _draggingTime = _draggingSound = NO;
}
- (void)scrollWheel:(NSEvent *)event { [video scrollWheel:event]; }
@end
