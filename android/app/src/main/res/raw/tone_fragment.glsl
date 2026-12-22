#version 300 es
#extension GL_EXT_YUV_target : require
precision highp float;
uniform highp __samplerExternal2DY2YEXT source;
uniform bool hlg, fullRange;
uniform float scenePeak;
#ifdef PROFILE5
uniform highp sampler2D curveTable;
uniform mat3 ipt, lms;
uniform vec3 bias;

#endif
in vec2 uv;
out vec4 pixel;

vec3 nits(vec3 v) {
    if (hlg) {
        vec3 scene = mix(v*v/3., (exp((v-.55991073)/.17883277)+.28466892)/12., greaterThan(v, vec3(.5)));
        return 1000. * scene * pow(dot(scene,vec3(.2627,.678,.0593)),.2);
    }
    // ST 2084 EOTF.
    vec3 p = pow(v, vec3(32./2523.));
    return 10000. * pow(max(p-.8359375,0.)/(18.8515625-18.6875*p),vec3(16384./2610.));
}

void main() {
    vec3 yuv = texture(source, uv).rgb;
#ifdef PROFILE5
    vec3 u = (yuv*1023.+.5)/1024.;
    vec3 mapped = vec3(texture(curveTable,vec2(u.x,.5)).r,texture(curveTable,vec2(u.y,.5)).g,
                       texture(curveTable,vec2(u.z,.5)).b);
    vec3 cones = nits(clamp(ipt*(mapped-bias),0.,1.));
    vec3 light = mat3(3.064397,-.656131,.017361, -2.165961,1.785569,-.047245,
                     .101557,-.129440,1.029889) * lms * cones * (100./203.);
#else
    yuv = fullRange ? yuv-vec3(0.,.5,.5) :
        (yuv*1023.-vec3(64.,512.,512.))/vec3(876.,896.,896.);
    vec3 rgb = yuv.xxx + vec3(1.4746*yuv.z, -.164553*yuv.y-.571353*yuv.z, 1.8814*yuv.y);
    vec3 light = nits(clamp(rgb,0.,1.));
#endif
    // Linear BT.2020 to BT.709, then a soft shoulder above 50 nits.
    vec3 c = mat3(1.6605,-.1246,-.0182, -.5876,1.1329,-.1006, -.0728,-.0083,1.1187)*light;
    float y = dot(light, vec3(.2627,.678,.0593));
    // Keep shadows unchanged. Adapt the shoulder to the HDR10+ scene maximum.
    float knee = !hlg && scenePeak > 0. ? mix(80., 40., smoothstep(100., 2000., scenePeak)) : 50.;
    float span = 100. - knee;
    c *= y <= knee ? .01 : (1. - .01 * span * span / (span + y - knee)) / y;
    // Fit out-of-gamut highlights into SDR without clipping individual channels.
    float gray = dot(c, vec3(.2126,.7152,.0722));
    float peak = max(max(c.r,c.g),c.b);
    float low = min(min(c.r,c.g),c.b);
    float saturation = min((1.-gray)/max(peak-gray,.00001),gray/max(gray-low,.00001));
    c = mix(vec3(gray), c, clamp(saturation,0.,1.));
    pixel = vec4(pow(clamp(c,0.,1.),vec3(1./2.4)),1.);
}
