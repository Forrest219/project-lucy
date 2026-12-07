#!/bin/sh
set -eu
mkdir -p /var/lib/openldap/lucy /run/openldap
if [ ! -f /var/lib/openldap/lucy/data.mdb ]; then
  hash=$(slappasswd -s "$(cat /run/secrets/hive_ldap_password)")
  slapadd -f /etc/openldap/slapd.conf <<EOF
dn: dc=lucy,dc=test
objectClass: dcObject
objectClass: organization
dc: lucy
o: Lucy Hive demo

dn: ou=people,dc=lucy,dc=test
objectClass: organizationalUnit
ou: people

dn: uid=lucy-ldap,ou=people,dc=lucy,dc=test
objectClass: inetOrgPerson
uid: lucy-ldap
cn: Lucy LDAP
sn: LDAP
userPassword: $hash
EOF
fi
exec slapd -f /etc/openldap/slapd.conf -h ldap:/// -d 0
