// A SAML Response signed outside this codebase: the Assertion was canonicalized with libxml2
// (xmllint --exc-c14n) and signed with openssl using RSA-SHA256, then frozen. It checks the
// canonicalizer against an independent implementation. Namespaces for xs and xsi are declared on
// the Response root, the Assertion uses a default namespace, and KeyInfo carries a placeholder
// that the verifier must ignore. Do not reformat the XML: any byte change breaks the signature.

export const FROZEN_IDP_CERT_PEM = `-----BEGIN CERTIFICATE-----
MIIC9jCCAd6gAwIBAgIUEvgyxYb2e3kG0rmsNn7SzVvJIy8wDQYJKoZIhvcNAQEL
BQAwGjEYMBYGA1UEAwwPRnJvemVuIFRlc3QgSWRQMCAXDTI2MTExNzAwMDAwMFoY
DzIxMjYxMDI0MDAwMDAwWjAaMRgwFgYDVQQDDA9Gcm96ZW4gVGVzdCBJZFAwggEi
MA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDeaZuU+IOjXL5ttDLc0e4iIas+
B2yJcnfhqJN4FEDaSnk8xGUM9Th5h6Jh7OfxVN/KA2+a03CgePJkH5waqPs02MZP
R52rrUk+zQr0KBD6N8S7NqO7s2liPcHn1ZigPV4kvUVlip/pVS0APbpfnRath9zc
uwzNyLPZAtv15lsFhQlYNRyWltgBOfoPSPeO+eW1U0YKW0tX7dIwpWJkGbtCmuYp
VuOntMs1qK7dkRz3jOnKkVz7OmY/mmovAc3Jqi7cHvtNxeUBo7ZY3Gv34fggo+0u
h2gO+2Eg6pzcSeCb25Bu5bAP+tpvo7zvsZ+Qavr6InYj9+hXKvzjYWSmb35vAgMB
AAGjMjAwMB0GA1UdDgQWBBQvhNZpeQ8czoCb6PJ+zWwFqjrl8jAPBgNVHRMBAf8E
BTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQB2Wcnk5189r3ViAxJ769YEBuEIhqNu
OSiDeu/gcRrhiEqhlQrlSZ0+Bbpm/+/wAq8qjpJ1LrhShwKx6b+aQNUJ+nmwxuk+
uSpEZCw1J14C8B6CWBx6mf8Nq1J4EqCI5YjzYlm01Kxh89UhTh8O8JcRI+XJhppE
LeMiJ4iFswwms8tsiqoCygvNLazIK9vC8W3h9GP5OdY/kAKgp6q0Y4MaCdZR9Ubh
NlypBlIMSmte7FaDwiNqVc3ryTFjPpjcsR5oLXGXY10/ji0ESSVNEUOXxQX+tUCp
lAwcnBQLvpdL77rm1MK2u+0Hv3L6C1NYPxCyt7VecObecBGYDAn8ND6I
-----END CERTIFICATE-----
`;

export const FROZEN_CONTEXT = {
  idpEntityId: 'https://idp.frozen.example/metadata',
  spEntityId: 'https://api.whatsapp-communication-engine.test/api/v1/auth/sso/saml/frozen/metadata',
  acsUrl: 'https://api.whatsapp-communication-engine.test/api/v1/auth/sso/saml/frozen/acs',
  requestId: '_frozenrequest0001',
  nowMs: Date.parse('2026-11-17T10:01:00Z'),
};

export const FROZEN_RESPONSE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" Destination="https://api.whatsapp-communication-engine.test/api/v1/auth/sso/saml/frozen/acs" ID="_frozenresponse0001" InResponseTo="_frozenrequest0001" IssueInstant="2026-11-17T10:00:00Z" Version="2.0">
  <Issuer xmlns="urn:oasis:names:tc:SAML:2.0:assertion">https://idp.frozen.example/metadata</Issuer>
  <samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>
  <Assertion xmlns="urn:oasis:names:tc:SAML:2.0:assertion" ID="_frozenassertion0001" IssueInstant="2026-11-17T10:00:00Z" Version="2.0">
    <Issuer>https://idp.frozen.example/metadata</Issuer><ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#_frozenassertion0001"><ds:Transforms><ds:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/><ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue>oMgc0IPqMY6NGAMDeacMRV9lLEC1taozhs0bamncsag=</ds:DigestValue></ds:Reference></ds:SignedInfo><ds:SignatureValue>
bh7VIvOu1QGy7kt1Wpgg8u9Hnh9FOhwa9+TeaqM7By4m5tzI9XIYI/eDXix/ume2
9bnoSMHhqnr7YUahVlhGW/yw5kDo9ucDGi37squUAVY+QpoZOB2QP75b9O2cofCH
Aj4TNz4zobuu2RaeaoWL7WDjmY1oZPU1iN10suDKPrHrOBAeS41Bw3xNeruEm4/L
tXaYi7wzmMAHlQmdvCycwLx+DUeyXx9SrPwq3jE/jdtUvgK9Ov68ARxJ+bVhO8gT
xDrhTlO5KRFihVJwuJD71njeMr44k46+xIZSyoCmda0xNVIfquvU41F4WrdK2adV
7ApPuc405lW/t4ZWHYcvZQ==
</ds:SignatureValue><ds:KeyInfo><ds:X509Data><ds:X509Certificate>IGNORED</ds:X509Certificate></ds:X509Data></ds:KeyInfo></ds:Signature>
    <Subject>
      <NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">jane.doe@frozen.example</NameID>
      <SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">
        <SubjectConfirmationData InResponseTo="_frozenrequest0001" NotOnOrAfter="2026-11-17T10:05:00Z" Recipient="https://api.whatsapp-communication-engine.test/api/v1/auth/sso/saml/frozen/acs"/>
      </SubjectConfirmation>
    </Subject>
    <Conditions NotBefore="2026-11-17T09:59:00Z" NotOnOrAfter="2026-11-17T10:05:00Z">
      <AudienceRestriction>
        <Audience>https://api.whatsapp-communication-engine.test/api/v1/auth/sso/saml/frozen/metadata</Audience>
      </AudienceRestriction>
    </Conditions>
    <AuthnStatement AuthnInstant="2026-11-17T10:00:00Z" SessionIndex="_s1">
      <AuthnContext><AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport</AuthnContextClassRef></AuthnContext>
    </AuthnStatement>
    <AttributeStatement>
      <Attribute Name="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"><AttributeValue xsi:type="xs:string">jane.doe@frozen.example</AttributeValue></Attribute>
      <Attribute Name="displayname"><AttributeValue xsi:type="xs:string">Jane &amp; Co &lt;Doe&gt;</AttributeValue></Attribute>
    </AttributeStatement>
  </Assertion>
</samlp:Response>
`;
