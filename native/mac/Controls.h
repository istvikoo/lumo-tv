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
@property NSString *title, *range, *rangeName;
@property NSArray<NSString *> *badges;
@property NSRect rangeRect;
@property double nextBadges;
@property (nonatomic, copy) NSDictionary *config;
@property (weak) LumoTracks *panel;
@property NSButton *pauseButton, *soundButton, *fullButton, *audioButton, *subsButton;
@property LumoStats *stats;
@property NSButton *infoButton, *rateButton;
@property NSButton *episodesButton, *previousButton, *nextButton, *chaptersButton, *previousChapter, *nextChapter;
@property (weak) NSView *ratePanel;
@property double playbackRate;
@property double subtitlePosition, keyTarget;
@property BOOL previewingKey;
@property double position, duration, buffered, volume, preview, deadline, noticeUntil;
@property BOOL startedFullscreen, muted, paused, hiddenControls, draggingTime, draggingSound, hovering;
@property NSString *notice;
- (void)wake;
- (void)tick;
- (void)skip:(double)seconds;
- (void)arrange;
- (void)showSound;
- (void)updateEpisodes:(NSDictionary *)menu;
- (void)showEpisodes:(id)sender;
- (void)showChapters:(id)sender;
- (void)next:(id)sender;
- (void)previous:(id)sender;
- (void)chapterBack:(id)sender;
- (void)chapterForward:(id)sender;
- (void)adjustVolume:(double)value;
- (void)seekTo:(double)target;
- (void)skipIntro:(id)sender;
- (void)chooseRate:(NSButton *)sender;
- (void)showTracks:(BOOL)subs;
@end

static LumoControls *controls;
// Kept between episodes: a sudden full volume is unpleasant.
static double lastVolume = 100;
static BOOL lastMuted;
static double lastRate = 1;
static NSString *const VOLUME = @"Lumo.Volume";

static double seekGoal = -1, seekSlack;
static void seekPlayer(double target, BOOL keyframe) {
    const char *command[] = {"seek", [NSString stringWithFormat:@"%.3f", target].UTF8String,
                             keyframe ? "absolute+keyframes" : "absolute+exact", NULL};
    mpv_command_async(player, 0, command);
}
// mpv takes the keyframe before the target, however far it is. YES = too far, now go to the exact place.
static BOOL correctSeek(void) {
    double goal = seekGoal, place = metric("time-pos");
    seekGoal = -1;
    if (goal < 0 || !seekSlack || fabs(goal - place) <= seekSlack + 0.05) return NO;
    seekPlayer(goal, NO);
    return YES;
}

#include "Episodes.h"

static CGFloat badgeWidth(NSString *name) {
    return ceil([name sizeWithAttributes:@{NSFontAttributeName:[NSFont monospacedDigitSystemFontOfSize:13 weight:NSFontWeightMedium]}].width) + 20;
}

@implementation LumoControls
// Short facts, as PlayerStats.badges on Android: resolution, codec, frame rate, dynamic range, surround sound.
- (void)updateBadges {
    if (uptime() < _nextBadges) return;
    _nextBadges = uptime() + 1;
    NSMutableArray *found = [NSMutableArray array];
    double width = metric("width"), height = metric("height");
    // Films are often cropped, so either side may tell the class.
    if (width >= 3200 || height >= 2000) [found addObject:@"4K"];
    else if (width >= 1800 || height >= 1000) [found addObject:@"1080p"];
    else if (width >= 1200 || height >= 700) [found addObject:@"720p"];
    else if (height > 0) [found addObject:[NSString stringWithFormat:@"%.0fp", height]];
    NSString *format = mpvText(@"video-format");
    NSString *codec = @{@"h264":@"H.264", @"hevc":@"HEVC", @"av1":@"AV1", @"vp9":@"VP9", @"vp8":@"VP8",
        @"mpeg2video":@"MPEG-2", @"mpeg4":@"MPEG-4", @"vc1":@"VC-1"}[format] ?: format.uppercaseString;
    if (codec.length) [found addObject:codec];
    double fps = metric("container-fps");
    if (!(fps > 0)) fps = metric("estimated-vf-fps");
    if (fps > 0) [found addObject:[NSString stringWithFormat:@"%.0f fps", fps]];
    if (_range) {
        BOOL pq = [mpvText(@"video-params/gamma") isEqual:@"pq"];
        _rangeName = metric("current-tracks/video/dolby-vision-profile") > 0 ? @"Dolby Vision"
            : !pq ? @"HLG" : metric("video-params/scene-max-r") > 0 ? @"HDR10+"
            : [mpvText(@"video-params/primaries") isEqual:@"bt.2020"] ? @"HDR10" : @"HDR";
        // Say so when the picture is converted.
        [found addObject:[_range hasSuffix:@"SDR"] ? [_rangeName stringByAppendingString:@" → SDR"] : _rangeName];
    }
    double channels = metric("current-tracks/audio/demux-channel-count"); // NaN without sound
    if (channels > 2) [found addObject:channels == 6 ? @"5.1" : channels == 8 ? @"7.1" : [NSString stringWithFormat:@"%.0f ch", channels]];
    if ([found isEqual:_badges]) return;
    _badges = found;
    [self setNeedsDisplay:YES];
}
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
    _volume = lastVolume;
    _muted = lastMuted;
    NSButton *back = [self button:@"arrow.left" size:21 action:@selector(back:) x:20 y:frame.size.height-90];
    back.autoresizingMask = NSViewMinYMargin;
    _soundButton = [self button:@"speaker.wave.3.fill" size:18 action:@selector(mute:) x:20 y:18];
    NSButton *rewind = [self button:@"gobackward.10" size:24 action:@selector(rewind:) x:frame.size.width/2-92 y:18];
    _pauseButton = [self button:@"pause.fill" size:25 action:@selector(toggle:) x:frame.size.width/2-24 y:18];
    NSButton *forward = [self button:@"goforward.10" size:24 action:@selector(forward:) x:frame.size.width/2+44 y:18];
    for (NSButton *button in @[rewind, _pauseButton, forward])
        button.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin;
    _playbackRate = lastRate;
    _rateButton = [NSButton buttonWithTitle:[NSString stringWithFormat:@"%g×", lastRate] target:self action:@selector(showRates:)];
    _rateButton.frame = NSMakeRect(frame.size.width-296,18,62,48);
    _rateButton.autoresizingMask = NSViewMinXMargin;
    _rateButton.bordered = NO;
    _rateButton.refusesFirstResponder = YES;
    _rateButton.font = [NSFont monospacedDigitSystemFontOfSize:15 weight:NSFontWeightSemibold];
    _rateButton.contentTintColor = lastRate == 1 ? NSColor.whiteColor : accent();
    [self addSubview:_rateButton];
    _infoButton = [self button:@"info.circle" size:19 action:@selector(info:) x:frame.size.width-230 y:18];
    _infoButton.autoresizingMask = NSViewMinXMargin;
    _stats = [[LumoStats alloc] initWithFrame:NSZeroRect];
    [self addSubview:_stats];
    _audioButton = [self button:@"waveform" size:20 action:@selector(audio:) x:frame.size.width-176 y:18];
    _subsButton = [self button:@"captions.bubble" size:20 action:@selector(subs:) x:frame.size.width-122 y:18];
    _audioButton.autoresizingMask = _subsButton.autoresizingMask = NSViewMinXMargin;
    _fullButton = [self button:@"arrow.up.left.and.arrow.down.right" size:19 action:@selector(full:) x:frame.size.width-68 y:18];
    _fullButton.autoresizingMask = NSViewMinXMargin;
    _episodesButton = [self button:@"list.bullet" size:19 action:@selector(showEpisodes:) x:190 y:18];
    _previousButton = [self button:@"backward.end.fill" size:18 action:@selector(previous:) x:238 y:18];
    _nextButton = [self button:@"forward.end.fill" size:18 action:@selector(next:) x:238 y:18];
    _chaptersButton = [self button:@"bookmark" size:18 action:@selector(showChapters:) x:286 y:18];
    _previousChapter = [self button:@"chevron.left.to.line" size:18 action:@selector(chapterBack:) x:frame.size.width/2-146 y:18];
    _nextChapter = [self button:@"chevron.right.to.line" size:18 action:@selector(chapterForward:) x:frame.size.width/2+98 y:18];
    _previousChapter.autoresizingMask = _nextChapter.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin;
    [self arrange];
    return self;
}

- (void)setConfig:(NSDictionary *)config {
    _config = config;
    _stats.strings = config;
    _rateButton.toolTip = config[@"playbackRate"];
    _infoButton.toolTip = [NSString stringWithFormat:@"%@ (I)", config[@"info"] ?: @"Info"];
    _audioButton.toolTip = [NSString stringWithFormat:@"%@ (A)", config[@"audio"] ?: @"♪"];
    _subsButton.toolTip = [NSString stringWithFormat:@"%@ (S)", config[@"subs"] ?: @"CC"];
    _episodesButton.toolTip = [NSString stringWithFormat:@"%@ (E)", config[@"episodeList"]];
    _previousButton.toolTip = [NSString stringWithFormat:@"%@ (P)", config[@"previous"]];
    _nextButton.toolTip = [NSString stringWithFormat:@"%@ (N)", config[@"next"]];
    _chaptersButton.toolTip = [NSString stringWithFormat:@"%@ (C)", config[@"chapters"]];
    _previousChapter.toolTip = config[@"previousChapter"];
    _nextChapter.toolTip = config[@"nextChapter"];
}

// Films have no episodes and many files have no chapters: such buttons are not shown.
- (void)arrange {
    _episodesButton.hidden = [episodes[@"labels"] count] < 2 && ![episodes[@"searching"] boolValue];
    _previousButton.hidden = !hasPrevious();
    _nextButton.hidden = !hasNext();
    _chaptersButton.hidden = _previousChapter.hidden = _nextChapter.hidden = !chapters.count;
    NSArray<NSButton *> *row = @[_episodesButton, _previousButton, _nextButton, _chaptersButton];
    NSInteger count = 0;
    for (NSButton *button in row) count += !button.hidden;
    // The smallest window has no room for four full buttons before the middle ones.
    CGFloat x = 190, room = NSWidth(self.bounds)/2 - (chapters.count ? 146 : 92) - x;
    CGFloat step = MIN(48, room / MAX(1, count));
    for (NSButton *button in row) {
        button.frame = NSMakeRect(x,18,step,48);
        if (!button.hidden) x += step;
    }
}
- (void)resizeSubviewsWithOldSize:(NSSize)oldSize {
    [super resizeSubviewsWithOldSize:oldSize];
    [self arrange];
}
- (void)updateEpisodes:(NSDictionary *)menu {
    episodes = menu;
    [self arrange];
    if (![_panel isKindOfClass:LumoEpisodes.class]) return;
    [_panel place];
    [_panel refresh];
}
- (void)openList:(Class)kind {
    [_ratePanel removeFromSuperview];
    if (!_stats.hidden) [self hideStats];
    [self wake];
    BOOL close = [_panel isKindOfClass:kind];
    [_panel removeFromSuperview];
    if (close) return;
    LumoTracks *list = [[kind alloc] initWithHost:self config:_config subtitles:NO];
    _panel = list;
}
- (void)showEpisodes:(id)sender {
    if (_episodesButton.hidden) return;
    menuOpened = YES;
    [self openList:LumoEpisodes.class];
}
- (void)showChapters:(id)sender { if (chapters.count) [self openList:LumoChapters.class]; }
- (void)previous:(id)sender { if (hasPrevious()) openEpisode(episodeIndex() - 1); }
- (void)next:(id)sender { if (hasNext()) openEpisode(episodeIndex() + 1); }
- (void)toChapter:(NSInteger)index { if (index >= 0) [self seekTo:[chapters[index][@"start"] doubleValue]]; }
- (void)chapterBack:(id)sender { [self toChapter:chapterBefore(_position)]; }
- (void)chapterForward:(id)sender { [self toChapter:chapterAfter(_position)]; }
- (void)skipIntro:(id)sender {
    hideSkip();
    double end = introEnd(_position);
    if (end >= 0) [self seekTo:end];
}

- (void)chooseRate:(NSButton *)sender {
    double rate = sender.tag / 100.0;
    if (mpv_set_property(player, "speed", MPV_FORMAT_DOUBLE, &rate) < 0) return;
    _playbackRate = lastRate = rate;
    _rateButton.title = sender.title;
    _rateButton.contentTintColor = rate == 1 ? NSColor.whiteColor : accent();
    [_ratePanel removeFromSuperview];
    [self wake];
}

- (void)showRates:(id)sender {
    [self wake];
    if (_ratePanel) {
        [_ratePanel removeFromSuperview];
        return;
    }
    [_panel removeFromSuperview];
    if (!_stats.hidden) [self hideStats];
    NSView *menu = [[NSView alloc] initWithFrame:NSMakeRect(NSMidX(_rateButton.frame)-110,108,220,218)];
    menu.autoresizingMask = NSViewMinXMargin;
    menu.wantsLayer = YES;
    menu.layer.cornerRadius = 16;
    menu.layer.backgroundColor = [NSColor colorWithSRGBRed:0.045 green:0.055 blue:0.08 alpha:0.95].CGColor;
    menu.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.15].CGColor;
    menu.layer.borderWidth = 1;
    NSTextField *heading = [NSTextField labelWithString:_config[@"playbackRate"] ?: @"×"];
    heading.font = [NSFont systemFontOfSize:15 weight:NSFontWeightSemibold];
    if (heading.fittingSize.width > 190) heading.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
    heading.frame = NSMakeRect(16,180,190,22);
    [menu addSubview:heading];
    NSArray<NSNumber *> *rates = @[@50,@75,@100,@110,@125,@150,@175,@200];
    for (NSInteger i = 0; i < rates.count; i++) {
        double rate = rates[i].doubleValue / 100;
        NSString *title = [NSString stringWithFormat:@"%g×",rate];
        NSButton *item = [NSButton buttonWithTitle:title target:self action:@selector(chooseRate:)];
        item.frame = NSMakeRect(14 + (i%2)*100,134 - (i/2)*40,92,34);
        item.tag = rates[i].integerValue;
        item.bordered = NO;
        item.refusesFirstResponder = YES;
        item.font = _rateButton.font;
        item.wantsLayer = YES;
        item.layer.cornerRadius = 8;
        BOOL active = _playbackRate == rate;
        item.contentTintColor = active ? accent() : NSColor.whiteColor;
        item.layer.backgroundColor = [(active ? accent() : NSColor.whiteColor) colorWithAlphaComponent:active ? 0.18 : 0.09].CGColor;
        [menu addSubview:item];
    }
    [self addSubview:menu];
    _ratePanel = menu;
}

- (void)hideStats {
    _stats.hidden = YES;
    _infoButton.contentTintColor = NSColor.whiteColor;
    [self wake];
}
- (void)info:(id)sender {
    [_ratePanel removeFromSuperview];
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
    [_ratePanel removeFromSuperview];
    if (!_stats.hidden) [self hideStats];
    [self wake];
    BOOL close = [_panel isMemberOfClass:LumoTracks.class] && _panel.subs == subs;
    [_panel removeFromSuperview];
    if (close) return;
    LumoTracks *menu = [[LumoTracks alloc] initWithHost:self config:_config subtitles:subs];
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
    NSString *subtitle = _config[@"subtitle"];
    CGFloat titleWidth = w - 80 - 40;
    for (NSString *name in _badges) titleWidth -= badgeWidth(name) + 6;
    label(subtitle ? _config[@"heading"] : _title, NSMakeRect(80,h-(subtitle ? 74 : 82),titleWidth,30), 21, YES);
    if (subtitle) label(subtitle, NSMakeRect(80,h-96,titleWidth,20), 14, YES);
    CGFloat x = w - 24;
    _rangeRect = NSZeroRect;
    for (NSString *name in _badges.reverseObjectEnumerator) {
        CGFloat width = badgeWidth(name);
        x -= width;
        NSRect rect = NSMakeRect(x,h-80,width,26);
        pill(rect, [NSColor colorWithWhite:1 alpha:0.14]);
        label(name, NSMakeRect(x,h-76,width,18), 13, NO);
        if (_range && [name hasPrefix:_rangeName]) _rangeRect = rect;
        x -= 6;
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
    if (_duration > 0) for (NSDictionary *chapter in chapters) {
        double start = [chapter[@"start"] doubleValue];
        if (start <= 0 || start >= _duration) continue;
        [[NSColor colorWithWhite:0 alpha:0.85] setFill];
        NSRectFill(NSMakeRect(NSMinX(bar) + NSWidth(bar)*start/_duration - 1, NSMinY(bar), 2, NSHeight(bar)));
    }
    pill(NSMakeRect(NSMaxX(fill)-6,78,12,12), accent());
    if (_hovering && _duration > 0) {
        CGFloat x = bar.origin.x + _preview*bar.size.width;
        pill(NSMakeRect(x-43,103,86,30), [NSColor colorWithWhite:0.05 alpha:0.9]);
        label(timestamp(_preview*_duration), NSMakeRect(x-43,108,86,20), 14, NO);
        NSInteger chapter = chapterAt(_preview*_duration);
        if (chapter >= 0) {
            CGFloat left = MIN(w-270, MAX(10, x-130));
            pill(NSMakeRect(left,136,260,26), [NSColor colorWithWhite:0.05 alpha:0.9]);
            label(chapters[chapter][@"title"], NSMakeRect(left+10,140,240,18), 13, NO);
        }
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
    if (holding) paused = 0; // waiting for data is not a pause
    if (_paused != paused) {
        _paused = paused;
        _pauseButton.image = symbol(paused ? @"play.fill" : @"pause.fill", 25);
        [self wake];
    }
    if (_panel || _ratePanel || !_stats.hidden || _previewingKey) [self wake];
    [_stats sample];
    _nextChapter.alphaValue = chapterAfter(_position) < 0 ? 0.35 : 1;
    _episodesButton.contentTintColor = [_panel isKindOfClass:LumoEpisodes.class] ? accent() : NSColor.whiteColor;
    _chaptersButton.contentTintColor = [_panel isKindOfClass:LumoChapters.class] ? accent() : NSColor.whiteColor;
    _audioButton.contentTintColor = [_panel isMemberOfClass:LumoTracks.class] && !_panel.subs ? accent() : NSColor.whiteColor;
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
    [self updateBadges];
    _buffered = 0;
    mpv_get_property(player, "demuxer-cache-duration", MPV_FORMAT_DOUBLE, &_buffered);
    BOOL full = (window.styleMask & NSWindowStyleMaskFullScreen) != 0;
    if (_fullButton.tag != full) {
        _fullButton.tag = full;
        _fullButton.image = symbol(full ? @"arrow.down.right.and.arrow.up.left" : @"arrow.up.left.and.arrow.down.right", 19);
    }
    [self setNeedsDisplayInRect:NSMakeRect(0,0,self.bounds.size.width,170)];
}

- (void)feedback:(NSString *)text {
    [self wake];
    _notice = text;
    _noticeUntil = NSProcessInfo.processInfo.systemUptime + 0.9;
    [self setNeedsDisplay:YES];
}

- (void)seekTo:(double)target {
    if (_duration <= 0 || [mpvText(@"seekable") isEqual:@"no"]) return;
    target = MIN(_duration, MAX(0, target));
    _keyTarget = target;
    // Outside the buffer: do not play a scrap of sound before the wait.
    if (target < _position || target > metric("demuxer-cache-time") - 3) hold();
    [_stats beginSeek];
    // Land on a nearby keyframe instead of decoding up to the exact frame.
    seekGoal = target;
    // A step of ten seconds is ten seconds.
    seekSlack = [_config[@"exact"] boolValue] || fabs(target - _position) <= 60 ? 0 : MIN(3, fabs(target - _position) / 4);
    seekPlayer(target, seekSlack > 0);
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
    // Already paused inside: now it is the viewer's pause.
    if (holding) return stopWaiting();
    mpv_command_string(player, "cycle pause");
}
- (void)full:(id)sender {
    [self wake];
    [window toggleFullScreen:nil];
}
- (void)showSound {
    int mute = _muted;
    lastVolume = _volume;
    lastMuted = _muted;
    mpv_set_property_async(player, 0, "mute", MPV_FORMAT_FLAG, &mute);
    mpv_set_property_async(player, 0, "volume", MPV_FORMAT_DOUBLE, &_volume);
    _soundButton.image = symbol(_muted || !_volume ? @"speaker.slash.fill" :
        _volume < 35 ? @"speaker.wave.1.fill" : _volume < 70 ? @"speaker.wave.2.fill" : @"speaker.wave.3.fill", 18);
}
- (void)updateSound {
    [self showSound];
    [self feedback:[NSString stringWithFormat:@"%.0f %%", _muted ? 0 : _volume]];
}
- (void)adjustVolume:(double)value {
    _volume = MIN(100, MAX(0, value));
    _muted = NO;
    // A silent start another day would look like a broken film.
    if (_volume > 0) [NSUserDefaults.standardUserDefaults setDouble:_volume forKey:VOLUME];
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
    if (wasHovering || _hovering) [self setNeedsDisplayInRect:NSMakeRect(0,0,self.bounds.size.width,170)];
}
- (void)mouseDown:(NSEvent *)event {
    if (_panel || _ratePanel) {
        [_ratePanel removeFromSuperview];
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
// The press began here, so its pressure comes here too.
- (void)pressureChangeWithEvent:(NSEvent *)event { [video pressureChangeWithEvent:event]; }
@end
