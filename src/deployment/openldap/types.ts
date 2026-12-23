export type OpenLDAPDeploymentOptions = {
  releaseName?: string;
  adminUser?: string;
  adminPassword?: string;
  baseDn?: string;
  usersOu?: string;
  groupsOu?: string;
  port?: number;
  /** LDAPS listen port when `enableTls` is true (default 1636). */
  ldapsPort?: number;
  /**
   * When true, slapd listens on LDAPS with a self-signed cert (for PQC
   * openssl s_client probes). Plain LDAP remains available on `port`.
   */
  enableTls?: boolean;
  imageRepository?: string;
  imageTag?: string;
  valuesFile?: string;
  seedLdifFile?: string;
};

export type OpenLDAPDeploymentConfig = {
  namespace: string;
  releaseName: string;
  adminUser: string;
  adminPassword: string;
  baseDn: string;
  usersOu: string;
  groupsOu: string;
  port: number;
  ldapsPort: number;
  enableTls: boolean;
  imageRepository: string;
  imageTag: string;
  seedLdifFile: string;
};

export type OpenLDAPBindConfig = {
  bindDn: string;
  bindSecret: string;
  usersDn: string;
  groupsDn: string;
  baseDn: string;
};
