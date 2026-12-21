// One set of timings per file. No URLs or torrent credentials leave the renderer for diagnostics.
@interface LumoStats : NSView
@property NSDictionary *strings;
@property NSString *source, *output;
@property double started, firstFrame, stallStart, stalled, seekStart, lastSeek, nextRefresh, lastRestart;
@property NSInteger stalls, seeks;
@property BOOL buffering;
@property double speed, peers, upload, seeders, loaded, total, lastDrops, fill;
@property BOOL expanded;
@property NSMutableArray<NSArray<NSNumber *> *> *history;
@property NSDictionary *values;
@property NSColor *statusColor;
@property NSString *status;
- (void)resetHistory;
- (void)fit;
- (void)sample;
- (void)cachePaused:(BOOL)paused;
- (void)beginSeek;
- (void)restart;
@end

static double uptime(void) { return NSProcessInfo.processInfo.systemUptime; }

static double metric(const char *name) {
    NSString *value = mpvText(@(name));
    return value.length ? value.doubleValue : NAN;
}

static double forwardBytes(void) {
    mpv_node state;
    if (mpv_get_property(player, "demuxer-cache-state", MPV_FORMAT_NODE, &state) < 0) return NAN;
    double bytes = NAN;
    if (state.format == MPV_FORMAT_NODE_MAP) {
        mpv_node_list *map = state.u.list;
        for (int i = 0; i < map->num; ++i) {
            if (!strcmp(map->keys[i], "fw-bytes") && map->values[i].format == MPV_FORMAT_INT64)
                bytes = map->values[i].u.int64;
        }
    }
    mpv_free_node_contents(&state);
    return bytes;
}

static NSString *measure(double value, int precision, NSString *unit) {
    if (!isfinite(value) || value < 0) return @"—";
    return [NSString stringWithFormat:@"%.*f %@", precision, value, unit ?: @""];
}

@implementation LumoStats
- (instancetype)initWithFrame:(NSRect)frame {
    if (!(self = [super initWithFrame:frame])) return nil;
    self.hidden = YES;
    self.wantsLayer = YES;
    self.layer.backgroundColor = [NSColor colorWithSRGBRed:0.045 green:0.055 blue:0.08 alpha:0.93].CGColor;
    self.layer.cornerRadius = 16;
    self.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.15].CGColor;
    self.layer.borderWidth = 1;
    _history = [NSMutableArray new];
    _speed = _peers = _lastSeek = -1;
    return self;
}
- (void)cachePaused:(BOOL)paused {
    _buffering = paused;
    if (!paused && _stallStart) {
        _stalled += uptime() - _stallStart;
        _stallStart = 0;
    }
    if (paused && revealed && !_seekStart && !_stallStart) {
        _stalls++;
        _stallStart = uptime();
    }
}
- (void)beginSeek {
    [self cachePaused:NO];
    _seekStart = uptime();
    _seeks++;
}
- (void)restart {
    if (_seekStart) {
        _lastRestart = uptime();
        _lastSeek = _lastRestart - _seekStart;
        _seekStart = 0;
    }
}
- (void)sample {
    double now = uptime();
    if (self.hidden || now < _nextRefresh) return;
    _nextRefresh = now + 1;
    NSDictionary *s = _strings;
    NSString *codec = mpvText(@"video-format").uppercaseString;
    NSString *hw = mpvText(@"hwdec-current");
    NSString *decoder = [hw isEqual:@"no"] ? @"CPU" : hw.length ? hw : @"—";
    double videoRate = metric("video-bitrate");
    double audioRate = metric("audio-bitrate");
    double total = (videoRate + (isfinite(audioRate) ? audioRate : 0)) * metric("speed");
    double dropped = metric("frame-drop-count") + metric("decoder-frame-drop-count");
    double duration = _stalled + (_stallStart ? now - _stallStart : 0);
    NSString *sec = s[@"seconds"];
    NSString *speed = s[@"mibps"];
    double read = metric("cache-speed"), buffer = metric("demuxer-cache-duration");
    double bytes = forwardBytes(), limit = metric("demuxer-max-bytes");
    _fill = limit > 0 && isfinite(bytes) ? MIN(1, bytes / limit) : 0;
    while (_history.count && now - _history.firstObject[0].doubleValue > 60)
        [_history removeObjectAtIndex:0];
    [_history addObject:@[@(now), @(_speed), @(read), @(buffer)]];
    BOOL falling = NO;
    if (_history.count >= 4) {
        NSArray<NSNumber *> *past = _history[_history.count - 4];
        falling = past[0].doubleValue > _lastRestart && now - past[0].doubleValue < 5 && buffer < past[3].doubleValue - 1;
    }
    _status = @"stable";
    _statusColor = NSColor.systemGreenColor;
    if (_seekStart || [mpvText(@"pause") isEqual:@"yes"]) {
        _status = _seekStart ? @"seeking" : @"paused";
        _statusColor = NSColor.lightGrayColor;
    } else if (_buffering) {
        _status = @"waiting";
        _statusColor = NSColor.systemRedColor;
    } else if (!isfinite(buffer)) {
        _status = @"—";
        _statusColor = NSColor.lightGrayColor;
    } else if (_lastDrops >= 0 && dropped > _lastDrops) {
        _status = @"dropping";
        _statusColor = accent();
    } else if (metric("duration") - metric("time-pos") > buffer + 1 && (buffer < 3 || falling)) {
        _status = buffer < 3 ? @"low" : @"falling";
        if (falling && total > 0 && read >= 0 && read < total/8)
            _status = _speed >= 0 && _speed < total/8 ? @"slowTorrent" : @"slowRead";
        _statusColor = buffer < 1 ? NSColor.systemRedColor : accent();
    }
    _lastDrops = dropped;
    NSScreen *screen = self.window.screen;
    NSString *format = [NSString stringWithFormat:@"%@ · %@×%@", codec.length ? codec : @"—",
                        mpvText(@"width") ?: @"—", mpvText(@"height") ?: @"—"];
    _values = @{
        @"format":format, @"source":_source ?: @"—", @"output":_output ?: @"—",
        @"fps":measure(metric("container-fps"), 3, @"FPS"), @"decoder":decoder,
        @"drops":measure(dropped, 0, @""), @"bitrate":measure(videoRate/1e6, 2, s[@"rateUnit"]),
        @"stream":measure(total/8/1048576, 2, speed), @"read":measure(read/1048576, 2, speed),
        @"ratio":total > 0 ? measure(read*8/total, 2, @"×") : @"—",
        @"buffer":measure(buffer, 1, sec),
        @"cache":[NSString stringWithFormat:@"%@ / %@",measure(bytes/1048576,1,@""),measure(limit/1048576,0,s[@"mib"])],
        @"mode":s[_expanded ? @"expanded" : @"adaptive"] ?: @"—",
        @"download":measure(_speed/1048576, 2, speed), @"upload":measure(_upload/1048576, 2, speed),
        @"seeds":[NSString stringWithFormat:@"%@ / %@",measure(_seeders,0,@""),measure(_peers,0,@"")],
        @"loaded":[NSString stringWithFormat:@"%@ / %@",measure(_loaded/1073741824,2,@""),measure(_total/1073741824,2,s[@"gib"])],
        @"hz":screen.maximumFramesPerSecond ? measure(screen.maximumFramesPerSecond,0,s[@"hzUnit"]) : @"—",
        @"edr":screen ? measure(screen.maximumExtendedDynamicRangeColorComponentValue,2,@"×") : @"—",
        @"first":measure(_firstFrame, 2, sec),
        @"stalls":[NSString stringWithFormat:@"%ld  ·  %@", (long)_stalls, measure(duration, 2, sec)],
        @"seeks":[NSString stringWithFormat:@"%ld  ·  %@", (long)_seeks, measure(_lastSeek, 2, sec)]
    };
    [self setNeedsDisplay:YES];
}
- (void)resetHistory {
    [_history removeAllObjects];
    _speed = _peers = _upload = _seeders = _loaded = _total = _lastDrops = -1;
    _nextRefresh = 0;
}
- (BOOL)isFlipped { return YES; }
- (void)resizeWithOldSuperviewSize:(NSSize)oldSize { [self fit]; }
- (void)fit {
    NSSize host = self.superview.bounds.size;
    CGFloat w = 740, h = 456;
    CGFloat scale = MAX(0.1, MIN(1, MIN((host.width-48)/w,(host.height-196)/h)));
    self.frame = NSMakeRect(host.width-24-w*scale, host.height-90-h*scale, w*scale, h*scale);
    self.bounds = NSMakeRect(0,0,w,h);
    [self setNeedsDisplay:YES];
}
static void statsText(NSString *text, CGFloat x, CGFloat y, CGFloat width, CGFloat size, NSColor *color, BOOL right) {
    NSMutableParagraphStyle *style = [NSMutableParagraphStyle new];
    style.alignment = right ? NSTextAlignmentRight : NSTextAlignmentLeft;
    style.lineBreakMode = NSLineBreakByTruncatingTail;
    NSFont *font = [NSFont monospacedDigitSystemFontOfSize:size weight:right || size != 13 ? NSFontWeightSemibold : NSFontWeightRegular];
    [text drawInRect:NSMakeRect(x,y,width,21) withAttributes:@{NSFontAttributeName:font,
        NSForegroundColorAttributeName:color, NSParagraphStyleAttributeName:style}];
}
- (void)section:(NSString *)title keys:(NSArray *)keys x:(CGFloat)x y:(CGFloat)y {
    statsText([(_strings[title] ?: title) uppercaseString],x,y,340,11,accent(),NO);
    for (NSString *key in keys) {
        y += 21;
        statsText(_strings[key] ?: key,x,y,161,13,NSColor.lightGrayColor,NO);
        statsText(_values[key],x+162,y,178,13,NSColor.whiteColor,YES);
    }
}
- (void)graph:(NSInteger)index title:(NSString *)title color:(NSColor *)color y:(CGFloat)y {
    statsText(title,20,y,145,12,color,NO);
    NSRect box = NSMakeRect(168,y,192,16);
    pill(box,[NSColor colorWithWhite:1 alpha:0.06]);
    double max = 0.001, end = _history.lastObject[0].doubleValue;
    for (NSArray<NSNumber *> *point in _history) max = MAX(max,point[index].doubleValue);
    NSBezierPath *path = [NSBezierPath bezierPath];
    BOOL connected = NO;
    for (NSArray<NSNumber *> *point in _history) {
        double value = point[index].doubleValue;
        if (!(value >= 0)) { connected = NO; continue; }
        NSPoint p = NSMakePoint(358-(end-point[0].doubleValue)*188/60,y+14-12*value/max);
        if (connected) [path lineToPoint:p]; else [path moveToPoint:p];
        connected = YES;
    }
    [color setStroke];
    path.lineWidth = 1.6;
    [path stroke];
    if (connected) {
        [color setFill];
        NSPoint last = path.currentPoint;
        [[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(last.x-2,last.y-2,4,4)] fill];
    }
}
- (void)drawRect:(NSRect)rect {
    if (!_values) return;
    CGFloat w = self.bounds.size.width;
    statsText(_strings[@"info"] ?: @"Lumo",20,15,175,15,NSColor.whiteColor,NO);
    statsText([@"●  " stringByAppendingString:_strings[_status] ?: _status],w-205,16,185,12,_statusColor,YES);
    [[NSColor colorWithWhite:1 alpha:0.13] setFill];
    NSRectFill(NSMakeRect(20,46,w-40,1));
    NSRectFill(NSMakeRect(370,60,1,376));
    [self section:@"TorrServer" keys:@[@"download",@"upload",@"seeds",@"loaded"] x:20 y:58];
    [self section:@"local" keys:@[@"read",@"stream",@"ratio",@"buffer",@"cache",@"mode"] x:20 y:170];
    pill(NSMakeRect(20,323,340,4),[NSColor colorWithWhite:1 alpha:0.16]);
    if (_fill > 0) pill(NSMakeRect(20,323,340*_fill,4),accent());
    [self section:@"history" keys:@[] x:20 y:341];
    [self graph:1 title:@"TorrServer" color:NSColor.systemTealColor y:363];
    [self graph:2 title:_strings[@"read"] color:NSColor.systemBlueColor y:390];
    [self graph:3 title:_strings[@"buffer"] color:accent() y:417];
    [self section:@"video" keys:@[@"format",@"bitrate",@"fps",@"decoder",@"drops"] x:390 y:58];
    [self section:@"display" keys:@[@"source",@"output",@"hz",@"edr"] x:390 y:199];
    [self section:@"session" keys:@[@"first",@"stalls",@"seeks"] x:390 y:323];
}
- (void)mouseDown:(NSEvent *)event {}
@end
