// A static model (vehicles, props, people, aircraft) as one indexed mesh, its uvs into a palette texture.

export interface ModelMesh {
  positions: Float32Array;  // x right, y forward, z up, m
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}
