#version 300 es
uniform mat4 transform;
out vec2 uv;
void main() {
    vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    uv = (transform * vec4(p, 0., 1.)).xy;
    gl_Position = vec4(2. * p - 1., 0., 1.);
}
