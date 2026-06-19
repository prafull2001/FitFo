-- Seed the 7 client-facing legal documents into public.legal_documents.
--
-- DR fix: 20260615230000_legal_documents.sql creates the table but never
-- seeded the docs (they were loaded ad-hoc). A rebuilt DB would have an
-- empty table, breaking the in-app consent gate (PAR-Q + versioned
-- acceptance) and the legal-doc viewer. This seeds them idempotently.
-- Bodies are dollar-quoted; on conflict (slug, version) keeps existing rows.

insert into public.legal_documents (slug, title, version, effective_date, body, required_at_signup, required_at_intake, sort_order, is_current)
values ($legaldoc$terms-of-service$legaldoc$, $legaldoc$Terms of Service$legaldoc$, $legaldoc$1.0$legaldoc$, null, $legaldoc$<!-- DRAFT v1.0. Not legal advice. Must be reviewed by a licensed attorney in the governing jurisdiction before use. -->

# Terms of Service

Version: 1.0

Effective date: [EFFECTIVE_DATE]

These Terms of Service (the "Terms") form a binding legal agreement between you ("you," "your," or "Client") and [COMPANY] ("[COMPANY]," "we," "us," or "our"). [COMPANY] operates and licenses the software platform (the "Platform," including our web application and installable progressive web app) through which fitness coaching services are delivered by your coaches (Jacob and Nuno). By creating an account, accessing the Platform, or using any service offered through it, you agree to these Terms. If you do not agree, do not use the Platform.

Please read these Terms carefully. They include an arbitration provision and a limitation of liability that affect your legal rights.

## 1. Relationship of the Parties

[COMPANY] owns and operates the Platform under a licensing arrangement. The fitness coaching services made available through the Platform are provided by your coaches (Jacob and Nuno), who operate their own coaching business and use the Platform under license from [COMPANY]. References in these Terms to services we provide include services delivered by your coaches through the Platform. Nothing in these Terms creates a partnership, joint venture, employment, agency, or fiduciary relationship between you and [COMPANY] or your coaches.

## 2. Eligibility

You must be at least 18 years old to create an account or use the Platform. The Platform is intended only for adults in the United States. By using the Platform, you represent and warrant that you are at least 18 years of age, that you are legally able to enter into this agreement, and that all information you provide is accurate and complete. We do not knowingly collect information from anyone under 18, and accounts found to belong to minors will be terminated.

## 3. Nature of the Services: Informational and Educational Only

The services offered through the Platform consist of general fitness coaching and education for healthy adults. These services include individualized training programs, nutrition and macronutrient guidance framed as general suggestions (and not as prescriptions), weekly check-ins, a weekly group coaching call, a community feed, and tools for uploading progress photos and logging body weight, workouts, and voice notes.

All content, guidance, programs, and communications provided through the Platform are for general informational and educational purposes only. They are not medical advice, physical therapy, psychological or mental health treatment, or registered dietitian services. Your coaches (Jacob and Nuno) are not acting as your physician, physical therapist, registered dietitian, psychologist, or other licensed healthcare provider, and no provider patient relationship is created by your use of the Platform. You should review the Medical Disclaimer, Scope of Practice, Liability Waiver, Physical Activity Readiness Questionnaire (PAR-Q), and Privacy Policy, each of which is incorporated into these Terms by reference.

You agree to consult a qualified physician before beginning any exercise or nutrition program, and to follow the guidance of your own licensed healthcare providers over any general information provided through the Platform.

## 4. No Guarantee of Results

Individual results vary and depend on many factors outside our control, including your effort, consistency, genetics, starting condition, adherence, sleep, stress, and overall health. We make no guarantee, representation, or warranty of any kind regarding any specific outcome, including any particular level of weight loss, weight gain, muscle gain, strength, body composition, performance, appearance, or health improvement. Any testimonials, examples, or before and after results shown anywhere are not promises and should not be interpreted as typical results you should expect.

## 5. Accounts and Your Responsibilities

You are responsible for maintaining the confidentiality of your account credentials and for all activity that occurs under your account. You agree to provide accurate, current, and complete information, to keep that information updated (including your health and intake answers), and to notify us promptly of any unauthorized use of your account. You are responsible for the devices and internet connection you use to access the Platform.

You agree to use the training programs, nutrition suggestions, and other guidance responsibly, to exercise within your own limits, to stop any activity that causes pain, dizziness, or other warning signs, and to seek appropriate medical attention when needed. You are solely responsible for your decisions about how to apply any information provided through the Platform.

## 6. Payment, Billing, and Cancellation

Paid services are billed through our third party payment processor, Stripe. By providing payment information, you authorize us and Stripe to charge the applicable fees, including any recurring subscription charges, to your selected payment method. Your payment card information is collected and processed by Stripe under its own terms and privacy policy. We do not store full payment card numbers.

Subscriptions renew automatically for successive billing periods at the then current price until cancelled. You may cancel your subscription at any time through the Platform or by contacting us at [COMPANY_EMAIL]. Cancellation stops future renewals and takes effect at the end of the current billing period. Except where required by law or expressly stated otherwise in writing, payments are non-refundable and we do not provide refunds or credits for partial billing periods, unused time, or services already made available. We may change prices on a going forward basis with reasonable notice. If a payment fails, we may suspend or terminate access until payment is resolved.

## 7. Intellectual Property and License to You

All training programs, nutrition materials, videos, text, graphics, software, and other content made available through the Platform (collectively, the "Content") are owned by [COMPANY], your coaches (Jacob and Nuno), or their respective licensors, and are protected by intellectual property and other laws. The Content, including any training program created or assigned to you, is licensed to you, not sold. You do not own the Content or any program delivered to you.

Subject to your compliance with these Terms and your payment of applicable fees, we grant you a limited, personal, non-exclusive, non-transferable, revocable license to access and use the Content solely for your own personal, non-commercial fitness use. You may not copy, reproduce, republish, distribute, share, sell, resell, sublicense, rent, lend, post publicly, or otherwise make the Content available to any other person, and you may not use the Content to provide coaching or training services to others. Any rights not expressly granted are reserved.

## 8. Your Content

You retain ownership of the content you submit through the Platform, including progress photos, logs, voice notes, and posts to the community feed ("Your Content"). By submitting Your Content, you grant [COMPANY] and your coaches (Jacob and Nuno) a non-exclusive, worldwide, royalty free license to host, store, process, display, and use Your Content as necessary to operate the Platform and provide the services to you. We will not use your progress photos or other personal content for marketing or testimonial purposes without your separate, explicit, opt-in consent as described in the Photo and Media Consent document. You are responsible for Your Content and represent that you have the rights necessary to submit it.

## 9. Community Feed and Acceptable Use

The Platform may include a community feed and a group coaching call where you can interact with your coaches and other clients. You agree to be respectful and to use these features lawfully. You agree not to:

- post content that is unlawful, harassing, abusive, defamatory, hateful, harmful, or sexually explicit;
- share another person's private or personal information without consent;
- give medical, diagnostic, or treatment advice to other members;
- impersonate any person or misrepresent your affiliation;
- upload viruses or malicious code, or attempt to gain unauthorized access to the Platform or its systems;
- scrape, copy, or harvest data or Content from the Platform;
- interfere with or disrupt the Platform, its servers, or networks; or
- use the Platform for any commercial purpose not expressly authorized by us.

We may remove content and suspend or terminate accounts that violate these rules, in our reasonable discretion. The community feed reflects the views of individual members and not of [COMPANY] or your coaches.

## 10. Termination

You may stop using the Platform and close your account at any time. We may suspend or terminate your access to all or part of the Platform at any time, with or without cause and with or without notice, including if we believe you have violated these Terms, if required by law, or if continuing to provide the services would create risk to you or others. Upon termination, your license to the Content ends and you must stop using it. Sections of these Terms that by their nature should survive termination (including intellectual property, disclaimers, limitation of liability, indemnification, and dispute resolution) will survive.

## 11. Disclaimer of Warranties

To the maximum extent permitted by law, the Platform, the Content, and all services are provided on an "as is" and "as available" basis, without warranties of any kind, whether express, implied, or statutory. We disclaim all implied warranties, including warranties of merchantability, fitness for a particular purpose, title, non-infringement, accuracy, and any warranties arising from course of dealing or usage of trade. We do not warrant that the Platform will be uninterrupted, error free, secure, or free of harmful components, or that any guidance or program will be suitable for your particular circumstances. Some jurisdictions do not allow certain disclaimers, so some of these may not apply to you.

## 12. Limitation of Liability

To the maximum extent permitted by law, [COMPANY], your coaches (Jacob and Nuno), and our and their respective owners, officers, employees, contractors, agents, and licensors will not be liable for any indirect, incidental, special, consequential, exemplary, or punitive damages, or for any loss of profits, revenue, data, goodwill, or other intangible losses, arising out of or relating to your use of (or inability to use) the Platform, the Content, or the services, including any injury, illness, or health outcome, even if advised of the possibility of such damages.

To the maximum extent permitted by law, the total aggregate liability of [COMPANY] and your coaches (Jacob and Nuno) for all claims arising out of or relating to these Terms, the Platform, the Content, or the services will not exceed the greater of the total amount you paid to us in the three (3) months immediately preceding the event giving rise to the claim, or one hundred United States dollars (100 USD). The limitations in this section apply regardless of the legal theory on which a claim is based and reflect an allocation of risk that is an essential basis of the agreement between us. Some jurisdictions do not allow certain limitations, so some of these may not apply to you.

## 13. Assumption of Risk

You acknowledge that physical exercise carries inherent risks, including the risk of serious injury, and that you participate voluntarily and at your own risk. Your use of the services is also governed by the separate Liability Waiver, which you must accept before participating.

## 14. Indemnification

You agree to defend, indemnify, and hold harmless [COMPANY], your coaches (Jacob and Nuno), and our and their respective owners, officers, employees, contractors, agents, and licensors from and against any claims, demands, damages, losses, liabilities, costs, and expenses (including reasonable attorneys' fees) arising out of or relating to your use of the Platform or services, Your Content, your violation of these Terms or any law, your violation of the rights of any third party, or any injury or harm resulting from your participation in exercise or your application of any guidance provided through the Platform.

## 15. Dispute Resolution, Arbitration, and Governing Law

Please read this section carefully. It affects how disputes are resolved and limits the ways you can seek relief.

These Terms are governed by the laws of the State of [GOVERNING_STATE], without regard to its conflict of laws rules.

Informal resolution first. Before starting an arbitration, you agree to contact us at [COMPANY_EMAIL] and attempt to resolve the dispute informally for at least thirty (30) days.

Binding arbitration. Except as stated below, any dispute, claim, or controversy arising out of or relating to these Terms, the Platform, the Content, or the services will be resolved by final and binding arbitration administered by a recognized arbitration provider under its applicable consumer or commercial rules, rather than in court. The arbitration will be conducted by a single arbitrator, will take place in the State of [GOVERNING_STATE] (or by remote means where available), and judgment on the award may be entered in any court of competent jurisdiction. The arbitrator has exclusive authority to resolve disputes about the interpretation or enforceability of this arbitration agreement.

Class action waiver. You and [COMPANY] agree that each may bring claims against the other only in an individual capacity, and not as a plaintiff or class member in any purported class, collective, or representative proceeding. The arbitrator may not consolidate more than one person's claims and may not preside over any form of class proceeding.

Exceptions. Either party may bring an individual claim in small claims court if it qualifies, and either party may seek injunctive or equitable relief in a court of competent jurisdiction to protect intellectual property or confidential information. To the extent any dispute is not subject to arbitration, the state and federal courts located in [GOVERNING_STATE] will have exclusive jurisdiction, and you consent to personal jurisdiction and venue there.

Opt out. You may opt out of this arbitration agreement by sending written notice to [COMPANY_EMAIL] within thirty (30) days of first accepting these Terms, stating your name and your intent to opt out.

## 16. Changes to These Terms

We may update these Terms from time to time. When we make material changes, we will update the version and effective date above and provide reasonable notice, such as by email or through the Platform. Your continued use of the Platform after changes take effect constitutes acceptance of the updated Terms. If you do not agree to the updated Terms, you must stop using the Platform.

## 17. General

These Terms, together with the documents incorporated by reference, are the entire agreement between you and [COMPANY] regarding the Platform and supersede any prior agreements. If any provision is held unenforceable, the remaining provisions will remain in full force, and the unenforceable provision will be modified to the minimum extent necessary to make it enforceable. Our failure to enforce any right is not a waiver. You may not assign these Terms without our consent; we may assign them in connection with a merger, acquisition, or sale of assets. Headings are for convenience only.

## 18. Contact

Questions about these Terms may be sent to [COMPANY] at [COMPANY_EMAIL].
$legaldoc$, true, true, 1, true)
on conflict (slug, version) do nothing;

insert into public.legal_documents (slug, title, version, effective_date, body, required_at_signup, required_at_intake, sort_order, is_current)
values ($legaldoc$privacy-policy$legaldoc$, $legaldoc$Privacy Policy$legaldoc$, $legaldoc$1.0$legaldoc$, null, $legaldoc$<!-- DRAFT v1.0. Not legal advice. Must be reviewed by a licensed attorney in the governing jurisdiction before use. -->

# Privacy Policy

Version: 1.0

Effective date: [EFFECTIVE_DATE]

This Privacy Policy explains how [COMPANY] ("[COMPANY]," "we," "us," or "our") collects, uses, shares, and protects personal information when you use our fitness coaching platform (the "Platform," including our web application and installable progressive web app). The Platform is operated by [COMPANY] under a licensing arrangement, and coaching services are delivered by your coaches (Jacob and Nuno). This policy applies to information processed in connection with the Platform.

The Platform is intended only for adults aged 18 and over in the United States. By using the Platform, you confirm you are at least 18 years old.

## 1. Information We Collect

We collect the following categories of information:

- Account information. Your name, email address, password (stored in hashed form), and basic profile details you provide when you register.
- Health and intake information. The answers you provide in intake forms and screening questionnaires, including the Physical Activity Readiness Questionnaire (PAR-Q), your health history, injuries, conditions, goals, dietary preferences, and similar information you choose to share with your coaches. This may include information about your health, which can be sensitive.
- Workout and nutrition logs. The training you log, exercises and sets completed, nutrition and macronutrient entries, and related notes.
- Body weight and progress measurements. The body weight values and other measurements you record over time.
- Progress photos. Photos you choose to upload to track your progress.
- Voice notes. Audio voice notes you record and send through the Platform.
- Community content. Posts, comments, and other content you submit to the community feed, and your participation in the weekly group coaching call.
- Payment information. When you pay for services, your payment is processed by Stripe. Stripe collects your payment card and billing details directly as a payment processor. We do not store full payment card numbers; we receive limited information such as a confirmation of payment, the last four digits of your card, and your subscription status.
- Device and technical information. Device type, browser, operating system, IP address, app version, and similar technical data, along with push notification tokens used to deliver notifications to your device, and basic usage and log data.

## 2. How We Use Information

We use personal information to:

- create and manage your account and authenticate you;
- provide the coaching services, including building and adjusting your training programs, providing nutrition and macronutrient suggestions, conducting weekly check-ins and the weekly group coaching call, and reviewing your logs, progress photos, body weight, and voice notes;
- screen for readiness to begin exercise and respond to information you share with your coaches;
- operate, maintain, secure, and improve the Platform;
- process payments and manage subscriptions through Stripe;
- send transactional and service related communications (such as account, billing, check-in, and security messages) by email through Resend;
- send push notifications you have enabled;
- respond to your requests and provide support;
- enforce our Terms of Service and protect the rights, safety, and security of users, [COMPANY], and your coaches; and
- comply with legal obligations.

We do not use your progress photos or other personal content for marketing or testimonials without your separate, explicit, opt-in consent as described in the Photo and Media Consent document.

## 3. Legal Bases and Sensitive Information

We process your information to perform our contract with you, with your consent (including for sensitive health information you share and for any marketing use of your photos), to pursue our legitimate interests in operating and securing the Platform, and to comply with law. Where we rely on consent, you may withdraw it at any time, which will not affect processing already carried out. Some health related information you provide may be considered sensitive, and you provide it voluntarily so that your coaches can serve you.

## 4. How We Share Information and Sub-Processors

We do not sell your personal information. We share information only as described here:

- Your coaches. Your coaches (Jacob and Nuno) access your account information, intake and health answers, logs, body weight, progress photos, voice notes, and community content in order to provide the coaching services.
- Service providers and sub-processors. We use the following third party providers to operate the Platform, each acting on our behalf or as an independent processor for its function:
  - Stripe, for payment processing and subscription billing.
  - Supabase, for database hosting and storage of Platform data.
  - Vercel, for application hosting and delivery.
  - Resend, for sending transactional and service email.
  These providers process information only as needed to perform their services and are bound by their own terms and privacy and security obligations.
- Legal and safety. We may disclose information if required by law, subpoena, or legal process, or where we believe in good faith that disclosure is necessary to protect the rights, property, or safety of any person, to investigate fraud, or to enforce our Terms.
- Business transfers. If [COMPANY] is involved in a merger, acquisition, financing, or sale of assets, information may be transferred as part of that transaction, subject to this policy.

## 5. Data Retention

We retain personal information for as long as your account is active and as needed to provide the services, and thereafter for as long as reasonably necessary to comply with our legal obligations, resolve disputes, enforce our agreements, and maintain business records. When information is no longer needed, we will delete or de-identify it. You may request deletion of your information as described below; some information may be retained where we have a legal basis or obligation to keep it (for example, certain transaction records).

## 6. Your Rights and Choices

Subject to applicable law, you may:

- access the personal information we hold about you;
- correct inaccurate or incomplete information;
- request deletion of your information;
- request a copy of certain information in a portable, machine readable format (export);
- withdraw consent where processing is based on consent, including revoking any marketing use of your photos; and
- object to or restrict certain processing.

Many of these actions can be performed directly in the Platform, including editing your profile and logs and managing notifications. To make a request we cannot fulfill in the Platform, contact us at [COMPANY_EMAIL]. We will verify your identity before acting on a request and will respond within the time required by applicable law. We will not discriminate against you for exercising your rights.

You can control push notifications through your device settings and can unsubscribe from non essential emails using the link in those emails. We do not sell personal information and do not share it for cross context behavioral advertising.

## 7. Security

We use reasonable administrative, technical, and organizational measures designed to protect personal information, including encryption in transit, access controls, hashed passwords, and reliance on reputable hosting and processing providers (Supabase, Vercel, Stripe, and Resend). No method of transmission or storage is completely secure, and we cannot guarantee absolute security. You are responsible for keeping your account credentials confidential and for notifying us of any suspected unauthorized access at [COMPANY_EMAIL].

## 8. Children

The Platform is for adults aged 18 and over only. We do not knowingly collect personal information from anyone under 18. If we learn that we have collected information from a person under 18, we will delete it. If you believe a minor has provided us information, contact us at [COMPANY_EMAIL].

## 9. International Users

The Platform is intended for use in the United States, and information is processed and stored in the United States. If you access the Platform from outside the United States, you understand that your information will be processed in the United States, where data protection laws may differ from those in your location.

## 10. Changes to This Policy

We may update this Privacy Policy from time to time. When we make material changes, we will update the version and effective date above and provide notice through the Platform or by email. Your continued use of the Platform after changes take effect constitutes acceptance of the updated policy.

## 11. Contact for Privacy Requests

For privacy questions or to exercise your rights, contact [COMPANY] at [COMPANY_EMAIL].
$legaldoc$, true, true, 2, true)
on conflict (slug, version) do nothing;

insert into public.legal_documents (slug, title, version, effective_date, body, required_at_signup, required_at_intake, sort_order, is_current)
values ($legaldoc$liability-waiver$legaldoc$, $legaldoc$Liability Waiver, Assumption of Risk, Release of Liability, and Indemnification$legaldoc$, $legaldoc$1.0$legaldoc$, null, $legaldoc$<!-- DRAFT v1.0. Not legal advice. Must be reviewed by a licensed attorney in the governing jurisdiction before use. -->

# Liability Waiver, Assumption of Risk, Release of Liability, and Indemnification

Version: 1.0

Effective date: [EFFECTIVE_DATE]

Please read this document carefully. It is a legally binding agreement that affects your legal rights, including your right to sue. By accepting it electronically, you give up certain legal rights in exchange for being permitted to participate in the services offered through the platform operated by [COMPANY] ("[COMPANY]") and delivered by your coaches (Jacob and Nuno). Do not accept this document unless you understand and agree to it.

In this document, "Released Parties" means [COMPANY] and your coaches (Jacob and Nuno), together with their respective owners, officers, employees, contractors, agents, licensors, and affiliates. "Services" means the fitness coaching and education made available through the platform, including individualized training programs, nutrition and macronutrient suggestions, weekly check-ins, the weekly group coaching call, the community feed, and tools for logging body weight, workouts, voice notes, and progress photos.

## 1. Voluntary Participation

You confirm that you are participating in the Services voluntarily, of your own free will, and for your own benefit. You are at least 18 years of age and legally able to enter into this agreement.

## 2. Assumption of the Inherent Risks of Exercise

You understand and acknowledge that physical exercise and fitness activities carry inherent risks that cannot be eliminated regardless of the care taken. These risks include, but are not limited to: muscle strains, sprains, tears, and pulls; joint, tendon, and ligament injuries; bone fractures; cuts, bruises, and abrasions; heat related illness and dehydration; fainting, dizziness, and loss of balance; aggravation of pre-existing conditions; cardiovascular events including heart attack and stroke; and other serious injury, permanent disability, or death.

You understand that these risks may result from your own actions or inaction, from the actions or inaction of others, from the condition of the equipment or environment you use, from the design or intensity of a training program, or from your physical condition. Knowing these risks, you freely and voluntarily assume all such risks, both known and unknown, and accept full responsibility for your participation.

## 3. Acknowledgment to Consult a Physician

You acknowledge that you have been advised to obtain clearance from a qualified physician before beginning any exercise or nutrition program, and that you assume full responsibility for deciding whether to do so. You confirm that you are in good physical condition and are not aware of any medical reason or condition that would prevent you from participating safely, or that if you are aware of any such condition, you have obtained appropriate medical clearance. You agree to complete the Physical Activity Readiness Questionnaire (PAR-Q) honestly and to follow its guidance, including consulting a physician before starting if you answered "yes" to any question.

## 4. Acknowledgment That Coaching Is Not Medical Care

You understand and agree that the Services are general fitness coaching and education only, and are not medical care, physical therapy, mental health treatment, or registered dietitian services. Your coaches (Jacob and Nuno) are not your physician, physical therapist, registered dietitian, psychologist, or other licensed healthcare provider, do not diagnose, treat, cure, or prevent any disease or condition, and do not prescribe medication, treatment, or meal plans as a substitute for professional care. Nutrition and macronutrient guidance is provided as general information and suggestions only. No provider patient relationship is created. You agree to rely on your own licensed healthcare providers for medical advice and to train at your own risk.

## 5. Release and Covenant Not to Sue

To the maximum extent permitted by law, in consideration for being permitted to participate in the Services, you hereby release, waive, discharge, and covenant not to sue the Released Parties from and for any and all claims, demands, causes of action, liabilities, damages, losses, costs, or expenses of any kind (including attorneys' fees) arising out of or relating to your participation in the Services or your use of the platform, including any injury, illness, disability, death, or property damage, whether caused by the ordinary negligence of the Released Parties or otherwise, to the fullest extent the law allows. You agree that this release is intended to be as broad and inclusive as permitted by the law of the State of [GOVERNING_STATE], and that if any portion is held invalid, the remainder will continue in full legal force and effect.

This release does not apply to liability that cannot be waived by law, such as gross negligence, willful misconduct, or recklessness where prohibited from waiver.

## 6. Indemnification

To the maximum extent permitted by law, you agree to defend, indemnify, and hold harmless the Released Parties from and against any and all claims, demands, damages, losses, liabilities, costs, and expenses (including reasonable attorneys' fees) brought by you or on your behalf, or by any third party, arising out of or relating to your participation in the Services, your use of the platform, your violation of this agreement or any law, or any injury or harm resulting from your exercise or from your application of any guidance provided through the platform.

## 7. Medical Emergency Acknowledgment

You understand that [COMPANY] and your coaches (Jacob and Nuno) are not able to provide emergency medical care and do not monitor you in real time. If you experience chest pain, shortness of breath, dizziness, fainting, severe pain, or any other symptom suggesting a medical emergency, you agree to stop immediately and to call 911 or seek emergency medical attention. You are responsible for your own safety and for arranging your own medical care, and you authorize, but do not require, the Released Parties to seek emergency assistance on your behalf if they reasonably believe it is necessary, at your expense.

## 8. Severability

If any provision of this agreement is found to be unenforceable or invalid, that provision will be limited or removed to the minimum extent necessary, and the remaining provisions will remain in full force and effect. The parties intend that this agreement be enforced to the greatest extent permitted by law.

## 9. Governing Law

This agreement is governed by the laws of the State of [GOVERNING_STATE], without regard to its conflict of laws rules. This agreement is in addition to, and does not replace, the Terms of Service and the other documents incorporated there.

## 10. Acknowledgment and Recorded Electronic Acceptance

By checking the acceptance box and submitting this document electronically, you acknowledge that:

- you have read this entire document and understand it;
- you understand that you are giving up substantial legal rights, including the right to sue the Released Parties for ordinary negligence to the extent permitted by law;
- you are signing it freely and voluntarily, without inducement, and intend it to be a complete and unconditional release to the fullest extent allowed by law; and
- your electronic acceptance has the same legal effect as a handwritten signature.

[COMPANY] will record and retain your acceptance, including your name, the date and time of acceptance, the version of this document accepted, and related technical information, as evidence of your agreement.

Name: ______________________________

Electronic signature (typed name): ______________________________

Date and time of acceptance: ______________________________

Document version accepted: 1.0
$legaldoc$, false, true, 3, true)
on conflict (slug, version) do nothing;

insert into public.legal_documents (slug, title, version, effective_date, body, required_at_signup, required_at_intake, sort_order, is_current)
values ($legaldoc$medical-disclaimer$legaldoc$, $legaldoc$Medical Disclaimer$legaldoc$, $legaldoc$1.0$legaldoc$, null, $legaldoc$<!-- DRAFT v1.0. Not legal advice. Must be reviewed by a licensed attorney in the governing jurisdiction before use. -->

# Medical Disclaimer

Version: 1.0

Effective date: [EFFECTIVE_DATE]

This Medical Disclaimer applies to the fitness coaching platform operated by [COMPANY] ("[COMPANY]") and to the coaching services delivered by your coaches (Jacob and Nuno). By using the platform, you acknowledge and agree to this disclaimer. It is incorporated into the Terms of Service.

## 1. Not Medical Advice

All content, training programs, nutrition and macronutrient guidance, check-ins, group coaching calls, community posts, and other communications provided through the platform are for general informational and educational purposes only. They are not medical advice, diagnosis, or treatment, and they are not physical therapy, psychological or mental health treatment, or registered dietitian services. Nutrition and macronutrient guidance is offered as general information and suggestions, not as a prescription or a meal plan intended to treat any condition. You should not rely on any information provided through the platform as a substitute for professional medical advice from a qualified healthcare provider.

## 2. No Doctor Patient Relationship

Using the platform and working with your coaches (Jacob and Nuno) does not create a doctor patient relationship, a provider patient relationship, or any other professional healthcare relationship. Your coaches are not your physician, physical therapist, registered dietitian, psychologist, or other licensed healthcare provider, and they do not diagnose, treat, cure, or prevent any disease, illness, injury, or condition, and do not prescribe medication or treatment. Always seek the advice of a qualified physician or other licensed provider with any questions you have about a medical condition, symptom, medication, or treatment.

## 3. Consult a Professional Before Starting and for Any Condition

You should consult a qualified physician before starting any exercise or nutrition program, and you should complete the Physical Activity Readiness Questionnaire (PAR-Q) honestly. If you have, or suspect you may have, any medical or mental health condition, including but not limited to heart disease, high blood pressure, diabetes, an eating disorder, a metabolic or endocrine condition, an injury, a musculoskeletal condition, or any chronic illness, or if you take any medication, you should consult your licensed healthcare provider before participating and should follow their guidance over any general information provided through the platform. Never disregard professional medical advice or delay seeking it because of something you read or were told through the platform.

## 4. Stop and Seek Care If Symptoms Occur

If at any time during or after exercise you experience chest pain, pressure, or tightness, shortness of breath, dizziness, lightheadedness, fainting, irregular heartbeat, severe or unusual pain, nausea, confusion, or any other warning sign, you should stop immediately and seek prompt medical attention. If you believe you are experiencing a medical emergency, call 911 or go to the nearest emergency room. [COMPANY] and your coaches do not provide emergency or urgent medical care and do not monitor you in real time.

## 5. Pregnancy

If you are pregnant, may be pregnant, are trying to become pregnant, or are postpartum, you should consult your physician or a qualified healthcare provider before starting or continuing any exercise or nutrition program, and you should follow their specific guidance. The general guidance provided through the platform is not tailored to pregnancy or postpartum recovery and is not a substitute for individualized medical advice.

## 6. No Guarantee and Assumption of Risk

Individual results vary, and no specific health, fitness, or body composition outcome is guaranteed. Exercise carries inherent risks, including the risk of serious injury, which you assume by participating. Please review the Liability Waiver and Scope of Practice documents, which apply to your use of the platform.

## 7. Contact

Questions about this disclaimer may be sent to [COMPANY] at [COMPANY_EMAIL].
$legaldoc$, false, true, 4, true)
on conflict (slug, version) do nothing;

insert into public.legal_documents (slug, title, version, effective_date, body, required_at_signup, required_at_intake, sort_order, is_current)
values ($legaldoc$par-q$legaldoc$, $legaldoc$Physical Activity Readiness Questionnaire (PAR-Q)$legaldoc$, $legaldoc$1.0$legaldoc$, null, $legaldoc$<!-- DRAFT v1.0. Not legal advice. Must be reviewed by a licensed attorney in the governing jurisdiction before use. -->

# Physical Activity Readiness Questionnaire (PAR-Q)

Version: 1.0

Effective date: [EFFECTIVE_DATE]

This Physical Activity Readiness Questionnaire (PAR-Q) is a short screening tool used by [COMPANY] and your coaches (Jacob and Nuno) to help identify whether you should speak with a physician before becoming more physically active. It is intended for healthy adults aged 18 and over. It is not a diagnosis and is not a substitute for medical advice. Please read each question carefully and answer every question honestly by selecting "Yes" or "No."

## The 7 Screening Questions

1. Has your doctor ever said that you have a heart condition and that you should only do physical activity recommended by a doctor?
   - Yes / No

2. Do you feel pain in your chest when you do physical activity?
   - Yes / No

3. In the past month, have you had chest pain when you were not doing physical activity?
   - Yes / No

4. Do you lose your balance because of dizziness, or do you ever lose consciousness?
   - Yes / No

5. Do you have a bone or joint problem (for example, back, knee, or hip) that could be made worse by a change in your physical activity?
   - Yes / No

6. Is your doctor currently prescribing drugs (for example, water pills) for your blood pressure or a heart condition?
   - Yes / No

7. Do you know of any other reason why you should not do physical activity?
   - Yes / No

## Scoring and What Your Answers Mean

If you answered "Yes" to one or more questions:

Talk with your doctor before you start becoming more physically active or before you begin any training or nutrition program offered through the platform. Tell your doctor about this questionnaire and which questions you answered "Yes" to. You may still be able to do any activity you want, as long as you start slowly and build up gradually, or you may need to restrict your activities to those that are safe for you. Discuss with your doctor the kinds of activity you wish to participate in and follow your doctor's advice. You acknowledge that you participate at your own risk and that the coaching provided through the platform is general fitness coaching and education only, and not medical advice.

If you answered "No" to all questions:

If you answered "No" honestly to all questions, you can be reasonably sure that you are able to start becoming more physically active, beginning slowly and building up gradually. This does not guarantee that exercise is safe for you in all circumstances.

Important notes that apply to everyone:

- Delay becoming more active if you are not feeling well because of a temporary illness such as a cold or fever; wait until you feel better.
- If you are or may be pregnant, talk with your doctor before you become more active.
- If your health changes so that you would then answer "Yes" to any of the above questions, tell your coaches (Jacob and Nuno) and your fitness or health professional, and ask whether you should change your physical activity plan.
- Stop any activity immediately and seek medical attention if you experience chest pain, dizziness, fainting, severe shortness of breath, or other warning signs.

This PAR-Q does not constitute medical clearance and does not create a provider patient relationship. Your coaches do not diagnose, treat, or prescribe. For any medical question, consult a qualified physician.

## Electronic Acknowledgment

By submitting this questionnaire electronically, you acknowledge that:

- you have read and understood each question and answered every question honestly and to the best of your knowledge;
- if you answered "Yes" to any question, you understand you should consult a physician before beginning, and you accept responsibility for doing so;
- you will promptly update your answers and notify your coaches if your health status changes; and
- your electronic acceptance has the same legal effect as a handwritten signature.

[COMPANY] will record and retain your responses, your name, and the date and time of submission, along with the version of this questionnaire, as part of your account record.

Name: ______________________________

Electronic signature (typed name): ______________________________

Date and time of submission: ______________________________

Questionnaire version: 1.0
$legaldoc$, false, false, 5, true)
on conflict (slug, version) do nothing;

insert into public.legal_documents (slug, title, version, effective_date, body, required_at_signup, required_at_intake, sort_order, is_current)
values ($legaldoc$scope-of-practice$legaldoc$, $legaldoc$Scope of Practice$legaldoc$, $legaldoc$1.0$legaldoc$, null, $legaldoc$<!-- DRAFT v1.0. Not legal advice. Must be reviewed by a licensed attorney in the governing jurisdiction before use. -->

# Scope of Practice

Version: 1.0

Effective date: [EFFECTIVE_DATE]

This Scope of Practice describes what your coaches (Jacob and Nuno) do and do not do as fitness coaches on the platform operated by [COMPANY] ("[COMPANY]"). Its purpose is to set clear and honest expectations and to make sure you understand the boundaries of the services. It is incorporated into the Terms of Service.

## 1. What Your Coaches Do

Your coaches (Jacob and Nuno) provide general fitness coaching and education for healthy adults. Within that role, they:

- design and adjust individualized training programs based on the information you provide and your stated goals;
- provide general nutrition and macronutrient guidance, framed as suggestions and general information to support your goals;
- conduct weekly check-ins to review your progress and adjust your plan;
- host a weekly group coaching call for education, motivation, and questions;
- offer accountability, coaching, and encouragement through the community feed and messaging;
- review the workouts, body weight, progress photos, and voice notes you choose to share; and
- teach exercise technique and general healthy lifestyle habits.

## 2. What Your Coaches Do Not Do

Your coaches (Jacob and Nuno) are fitness coaches. They are not physicians, physical therapists, registered dietitians, nurses, psychologists, or other licensed healthcare providers, and they do not hold themselves out as such. Working with them does not create a provider patient relationship. Specifically, your coaches do not:

- diagnose, treat, cure, or manage any disease, illness, injury, or medical or mental health condition;
- prescribe, recommend changing, or advise stopping any medication, supplement, medical treatment, or therapy;
- provide medical advice, physical therapy, rehabilitation of an injury, or mental health counseling or treatment;
- order or interpret laboratory tests, imaging, or other medical diagnostics;
- prescribe a meal plan to treat a condition, or provide medical nutrition therapy; their nutrition and macronutrient guidance is general information and suggestions only, not a meal prescription;
- provide care for, or guidance specific to, pregnancy, postpartum recovery, eating disorders, or clinical conditions; or
- provide emergency or urgent care, or monitor you in real time.

## 3. Nutrition Guidance Is General Information

Any nutrition or macronutrient guidance provided through the platform is general educational information and a set of suggestions to help you work toward your goals. It is not individualized medical nutrition therapy and is not intended to diagnose, treat, or manage any medical condition. If you have a medical condition, a history of disordered eating, food allergies, or specific dietary needs, you should work with a registered dietitian or physician, and you should follow their guidance over any general suggestions provided through the platform.

## 4. Your Responsibilities

You are responsible for being honest and complete in your intake and screening answers, for keeping your coaches informed of any changes in your health, for exercising within your own limits, for stopping when you experience pain or warning signs, and for obtaining appropriate medical care. You agree to follow the guidance of your licensed healthcare providers over any general information provided through the platform.

## 5. Referral Commitment

Your coaches (Jacob and Nuno) are committed to staying within their scope. They will encourage you to consult, or be evaluated by, an appropriate licensed professional, and may decline to provide guidance until you have done so, when they become aware of circumstances that fall outside fitness coaching. These circumstances include, for example:

- signs or symptoms that may indicate a medical or cardiovascular problem, such as chest pain, shortness of breath, dizziness, or fainting;
- an injury, persistent pain, or a musculoskeletal problem that may need evaluation or rehabilitation (referral to a physician or physical therapist);
- a known or suspected medical condition, or use of medication, where exercise or nutrition changes may carry risk (referral to a physician);
- pregnancy, postpartum status, or a desire to train during pregnancy (referral to a physician or qualified provider);
- a need for individualized or clinical nutrition guidance, food allergies, or a medical condition affecting diet (referral to a registered dietitian);
- signs of disordered eating, or mental health concerns (referral to a physician or qualified mental health professional); and
- any other situation that, in your coaches' judgment, calls for the attention of a licensed healthcare professional.

A referral is a recommendation that you seek appropriate professional care. It is your responsibility to act on it. [COMPANY] and your coaches are not responsible for the services of any third party professional.

## 6. Contact

Questions about this Scope of Practice may be sent to [COMPANY] at [COMPANY_EMAIL].
$legaldoc$, false, false, 6, true)
on conflict (slug, version) do nothing;

insert into public.legal_documents (slug, title, version, effective_date, body, required_at_signup, required_at_intake, sort_order, is_current)
values ($legaldoc$photo-media-consent$legaldoc$, $legaldoc$Photo and Media Consent$legaldoc$, $legaldoc$1.0$legaldoc$, null, $legaldoc$<!-- DRAFT v1.0. Not legal advice. Must be reviewed by a licensed attorney in the governing jurisdiction before use. -->

# Photo and Media Consent

Version: 1.0

Effective date: [EFFECTIVE_DATE]

This Photo and Media Consent explains how progress photos and other media you upload to the platform operated by [COMPANY] ("[COMPANY]") and used in your coaching with your coaches (Jacob and Nuno) are handled. It distinguishes between in-app use (which is the default and necessary to provide the service) and marketing or testimonial use (which requires your separate, explicit, opt-in consent and is always revocable). This consent is incorporated into the Terms of Service and is subject to the Privacy Policy.

## 1. Default: In-App Use Only

When you upload progress photos, body images, voice notes, or other media to the platform, they are used by default solely to provide the coaching services to you. This in-app use includes:

- displaying your photos and media back to you in your own account to track your progress over time;
- allowing your coaches (Jacob and Nuno) to view your photos and media in order to assess your progress, give feedback, and adjust your program; and
- securely storing your photos and media as part of your account record on our hosting and database providers.

Your progress photos and media are private to you and your coaches by default. They are not posted to the community feed, shown to other clients, or used for any marketing, advertising, promotional, or testimonial purpose unless you give the separate explicit consent described below. If you post media to the community feed yourself, you understand that other members and your coaches can see it.

## 2. Marketing and Testimonial Use Requires Separate Opt-In Consent

We will not use your progress photos, images, likeness, voice, name, statements, or other media for marketing, advertising, promotion, social media, websites, testimonials, case studies, or any public facing purpose unless you provide separate, explicit, written opt-in consent for that use. This consent is entirely optional. It is not required to use the platform or to receive coaching, and declining it will not affect the services you receive.

If you choose to opt in, you may be asked to confirm:

- which media may be used (for example, specific before and after photos);
- where it may be used (for example, the platform's website, social media accounts, or advertising);
- whether your first name, initials, or full name may be shown, or whether you wish to remain anonymous; and
- the duration of the permission.

Where you grant marketing consent, you grant [COMPANY] and your coaches (Jacob and Nuno) a non-exclusive, royalty free license to use the specified media for the specified purposes, subject to the limits you select and your right to revoke. You confirm that you are at least 18 years old and that the media is of you and that you have the right to grant this permission. You will not be paid for this use unless separately agreed in writing.

## 3. Revoking Your Consent

You may revoke your marketing and testimonial consent at any time, for any reason, by notifying us at [COMPANY_EMAIL] or through the platform. When you revoke consent:

- we will stop using the affected media for new marketing and testimonial purposes within a reasonable time;
- we will remove or stop displaying the affected media from channels we control as soon as reasonably practicable; and
- we may be unable to recall or remove materials that were already printed, distributed, cached, reshared by third parties, or published before revocation, and we are not responsible for copies outside our control.

Revoking marketing consent does not affect the default in-app use of your photos and media, which continues for as long as needed to provide the service to you, and does not affect any use that occurred before revocation.

## 4. Deletion of Your Photos and Media

You may delete progress photos and media from your account, and you may request deletion of your stored media, as described in the Privacy Policy. Deletion of in-app media is separate from revoking marketing consent, and you may do either or both.

## 5. Acknowledgment

By accepting this document, you acknowledge that you have read and understood it, that in-app use of your photos and media is necessary to provide the service, and that any marketing or testimonial use requires your separate explicit opt-in consent and is revocable. Your electronic acceptance has the same legal effect as a handwritten signature, and [COMPANY] will record and retain your acceptance and any separate marketing opt-in, including the date, time, and version.

In-app use (required to provide the service): acknowledged by acceptance of this document and the Terms of Service.

Marketing and testimonial use (optional): I separately and explicitly consent to the marketing and testimonial use of my media as described above.

- [ ] Yes, I opt in to marketing and testimonial use (optional).
- [ ] No, I do not opt in (default).

Name: ______________________________

Electronic signature (typed name): ______________________________

Date and time: ______________________________

Document version: 1.0

## 6. Contact

Questions or revocation requests may be sent to [COMPANY] at [COMPANY_EMAIL].
$legaldoc$, false, false, 7, true)
on conflict (slug, version) do nothing;
